// Co-opBridge Full-Stack Server
// Uses only Node.js built-in modules (http, fs, path, crypto, node:sqlite).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { isEmailConfigured, sendPasswordResetEmail, sendMatchEmail, sendInterviewEmail } from "./mailer.js";
import { getExternalJobs } from "./jobsFeed.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const DB_PATH = path.join(DATA_DIR, "coopbridge.db");
const PORT = Number(process.env.PORT || 4173);
const IS_PROD = process.env.NODE_ENV === "production";
const ENABLE_DEMO = process.env.ENABLE_DEMO_ACCOUNTS === "true" || (!IS_PROD && process.env.ENABLE_DEMO_ACCOUNTS !== "false");
const HOST = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
const SESSION_COOKIE = "cb_session";
const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB

const AREAS = [
  "Software Engineering",
  "Web & Mobile Development",
  "Data Science & AI",
  "Cybersecurity & IT",
  "Cloud & DevOps",
  "Game Development & AR/VR",
  "Electrical & Hardware",
  "Computer Engineering",
  "Mechanical & Robotics",
  "Civil & Structural Engineering",
  "Chemical & Process Engineering",
  "Industrial & Manufacturing",
  "Aerospace Engineering",
  "Environmental & Sustainability",
  "Product & UX Design",
  "Graphic Design & Media",
  "Architecture & Interior Design",
  "Finance & Banking",
  "Accounting & Audit",
  "Marketing & Growth",
  "Business & Operations",
  "Supply Chain & Logistics",
  "Biotech & Life Sciences",
  "Healthcare & Nursing",
  "Human Resources & Talent",
  "Law, Policy & Compliance",
];

function cleanArea(value, fallback = AREAS[0]) {
  const trimmed = String(value || "").trim().slice(0, 80);
  return trimmed || fallback;
}
const TERMS = ["Year 2 · Sem 3", "Year 2 · Sem 4", "Year 3", "Year 4"];
const MODES = ["Hybrid", "Remote", "On-site"];

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK (role IN ('student', 'company')),
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS student_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      school TEXT NOT NULL DEFAULT '',
      area TEXT NOT NULL DEFAULT 'Software Engineering',
      term TEXT NOT NULL DEFAULT 'Year 2 · Sem 3',
      work_mode TEXT NOT NULL DEFAULT 'Hybrid',
      location TEXT NOT NULL DEFAULT '',
      gpa REAL,
      skills TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      resume_url TEXT NOT NULL DEFAULT '',
      resume_filename TEXT NOT NULL DEFAULT '',
      portfolio_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_name TEXT NOT NULL,
      title TEXT NOT NULL,
      area TEXT NOT NULL,
      term TEXT NOT NULL,
      work_mode TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      hourly_pay REAL,
      skills TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      website_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS interests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      student_interested INTEGER NOT NULL DEFAULT 0,
      company_interested INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_user_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS interviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      proposed_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scheduled_for TEXT NOT NULL,
      duration_min INTEGER NOT NULL DEFAULT 30,
      meeting_link TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      target_tab TEXT NOT NULL DEFAULT 'matches',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Ensure existing databases get the resume_filename column
  const cols = db.prepare("PRAGMA table_info(student_profiles)").all();
  if (!cols.some((c) => c.name === "resume_filename")) {
    db.exec("ALTER TABLE student_profiles ADD COLUMN resume_filename TEXT NOT NULL DEFAULT '';");
  }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { hash, salt };
}

function verifyPassword(password, salt, storedHash) {
  const hash = crypto.scryptSync(String(password), salt, 64);
  const stored = Buffer.from(storedHash, "hex");
  if (hash.length !== stored.length) return false;
  return crypto.timingSafeEqual(hash, stored);
}

function safeUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  if (/^\/api\/resumes\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function parseSkills(text) {
  return String(text || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function computeMatch(target, candidate) {
  let score = 0;
  if (target.area && candidate.area === target.area) {
    score += 50;
  } else {
    score += 8;
  }

  if (target.term && candidate.term === target.term) {
    score += 20;
  } else {
    score += 6;
  }

  if (target.work_mode && candidate.work_mode === target.work_mode) {
    score += 15;
  } else if (target.work_mode === "Remote" || candidate.work_mode === "Remote") {
    score += 9;
  } else {
    score += 3;
  }

  const targetSkills = parseSkills(target.skills).map((s) => s.toLowerCase());
  const candidateSkills = parseSkills(candidate.skills);
  const matchedSkills = [];
  const otherSkills = [];

  for (const s of candidateSkills) {
    if (targetSkills.includes(s.toLowerCase())) {
      matchedSkills.push(s);
    } else {
      otherSkills.push(s);
    }
  }

  if (targetSkills.length > 0 && candidateSkills.length > 0) {
    const ratio = matchedSkills.length / Math.max(1, Math.min(targetSkills.length, candidateSkills.length));
    score += Math.round(ratio * 15);
  } else {
    score += 8;
  }

  return {
    score: Math.min(99, Math.max(12, score)),
    matchedSkills,
    otherSkills,
  };
}

function seedIfEmpty() {
  if (!ENABLE_DEMO) return;
  const countRow = db.prepare("SELECT COUNT(*) AS count FROM users").get();
  if (countRow.count > 0) return;

  const insertUser = db.prepare(
    "INSERT INTO users (role, email, password_hash, salt, name) VALUES (?, ?, ?, ?, ?)",
  );
  const insertProfile = db.prepare(
    `INSERT INTO student_profiles
     (user_id, school, area, term, work_mode, location, gpa, skills, bio, resume_url, portfolio_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertRole = db.prepare(
    `INSERT INTO roles
     (company_user_id, company_name, title, area, term, work_mode, location, hourly_pay, skills, summary, website_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertInterest = db.prepare(
    `INSERT INTO interests (student_user_id, role_id, student_interested, company_interested)
     VALUES (?, ?, ?, ?)`,
  );
  const insertMessage = db.prepare(
    `INSERT INTO messages (student_user_id, role_id, sender_user_id, sender_name, body)
     VALUES (?, ?, ?, ?, ?)`,
  );

  const demoPw = "demo1234";

  // Seed Companies
  const companyData = [
    { name: "Northstar Cloud", email: "hiring@northstar.demo" },
    { name: "Veridian Health AI", email: "talent@veridian.demo" },
    { name: "Kestrel Motion", email: "coop@kestrel.demo" },
    { name: "Looma Labs", email: "design@looma.demo" },
  ];
  const companies = {};
  for (const c of companyData) {
    const { hash, salt } = hashPassword(demoPw);
    const res = insertUser.run("company", c.email, hash, salt, c.name);
    companies[c.name] = Number(res.lastInsertRowid);
  }

  // Seed Students
  const studentData = [
    {
      name: "Maya Patel",
      email: "maya@waterloo.demo",
      school: "University of Waterloo",
      area: "Software Engineering",
      term: "Year 2 · Sem 3",
      work_mode: "Hybrid",
      location: "Toronto, ON",
      gpa: 3.8,
      skills: "Python, SQL, Docker, REST APIs, Git, React",
      bio: "Built a campus transit tracker used by 1,200 students. Seeking a backend or full-stack co-op with strong mentorship.",
      resume_url: "https://example.com/resumes/maya-patel",
      portfolio_url: "https://github.com/maya-patel-demo",
    },
    {
      name: "Devon Brooks",
      email: "devon@gatech.demo",
      school: "Georgia Tech",
      area: "Data & AI",
      term: "Year 3",
      work_mode: "Hybrid",
      location: "Atlanta, GA",
      gpa: 3.7,
      skills: "Python, Pandas, SQL, PyTorch, Statistics",
      bio: "Undergraduate researcher in healthcare NLP. Excited to ship real ML pipelines during a 4-month co-op.",
      resume_url: "https://example.com/resumes/devon-brooks",
      portfolio_url: "https://github.com/devon-brooks-demo",
    },
    {
      name: "Sofia Alvarez",
      email: "sofia@mcgill.demo",
      school: "McGill University",
      area: "Product & UX",
      term: "Year 2 · Sem 4",
      work_mode: "Remote",
      location: "Montreal, QC",
      gpa: 3.9,
      skills: "Figma, User Research, Prototyping, Wireframing, HTML",
      bio: "Design lead for our college hackathon. Passionate about accessible tools and clear onboarding flows.",
      resume_url: "https://example.com/resumes/sofia-alvarez",
      portfolio_url: "https://example.com/portfolios/sofia-ux",
    },
    {
      name: "Liam Chen",
      email: "liam@ubc.demo",
      school: "UBC Engineering",
      area: "Mechanical & Robotics",
      term: "Year 3",
      work_mode: "On-site",
      location: "Vancouver, BC",
      gpa: 3.6,
      skills: "SolidWorks, CAD, C++, ROS, Prototyping",
      bio: "Rover team chassis lead. Designed and machined a custom sensor gimbal mount on campus.",
      resume_url: "https://example.com/resumes/liam-chen",
      portfolio_url: "https://example.com/portfolios/liam-rover",
    },
    {
      name: "Priya Nair",
      email: "priya@utoronto.demo",
      school: "University of Toronto",
      area: "Software Engineering",
      term: "Year 2 · Sem 3",
      work_mode: "Remote",
      location: "Toronto, ON",
      gpa: 3.9,
      skills: "JavaScript, React, TypeScript, CSS, Git, Node.js",
      bio: "Teaching assistant for intro web programming. Excited to ship fast, accessible product UIs.",
      resume_url: "https://example.com/resumes/priya-nair",
      portfolio_url: "https://github.com/priya-nair-demo",
    },
  ];
  const students = {};
  for (const s of studentData) {
    const { hash, salt } = hashPassword(demoPw);
    const res = insertUser.run("student", s.email, hash, salt, s.name);
    const id = Number(res.lastInsertRowid);
    students[s.name] = id;
    insertProfile.run(
      id,
      s.school,
      s.area,
      s.term,
      s.work_mode,
      s.location,
      s.gpa,
      s.skills,
      s.bio,
      s.resume_url,
      s.portfolio_url,
    );
  }

  // Seed Roles
  const rBackend = Number(
    insertRole.run(
      companies["Northstar Cloud"],
      "Northstar Cloud",
      "Backend Engineering Co-op",
      "Software Engineering",
      "Year 2 · Sem 3",
      "Hybrid",
      "Toronto, ON",
      32,
      "Python, SQL, Docker, REST APIs, Git",
      "Build scalable billing APIs alongside a mentorship pod of senior engineers. Weekly code reviews and demo day.",
      "https://example.com/northstar-cloud",
    ).lastInsertRowid,
  );
  const rFrontend = Number(
    insertRole.run(
      companies["Northstar Cloud"],
      "Northstar Cloud",
      "Frontend & Design Systems Co-op",
      "Software Engineering",
      "Year 2 · Sem 3",
      "Remote",
      "Remote (North America)",
      30,
      "JavaScript, React, TypeScript, CSS, Git",
      "Ship accessible UI components for our developer console used by thousands of student builders.",
      "https://example.com/northstar-cloud/careers",
    ).lastInsertRowid,
  );
  const rMl = Number(
    insertRole.run(
      companies["Veridian Health AI"],
      "Veridian Health AI",
      "Applied ML & Data Co-op",
      "Data & AI",
      "Year 3",
      "Hybrid",
      "Boston, MA",
      36,
      "Python, Pandas, SQL, PyTorch, Statistics",
      "Clean clinical datasets, train forecasting prototypes, and present findings to product clinicians.",
      "https://example.com/veridian-ai",
    ).lastInsertRowid,
  );
  const rRobotics = Number(
    insertRole.run(
      companies["Kestrel Motion"],
      "Kestrel Motion",
      "Autonomous Robotics Co-op",
      "Mechanical & Robotics",
      "Year 3",
      "On-site",
      "Waterloo, ON",
      31,
      "SolidWorks, CAD, C++, ROS, Prototyping",
      "Design lightweight sensor mounts and run warehouse test loops with our hardware team.",
      "https://example.com/kestrel-motion",
    ).lastInsertRowid,
  );
  const rUx = Number(
    insertRole.run(
      companies["Looma Labs"],
      "Looma Labs",
      "Product Design (UX) Co-op",
      "Product & UX",
      "Year 2 · Sem 4",
      "Remote",
      "Remote",
      28,
      "Figma, User Research, Prototyping, Wireframing, HTML",
      "Partner with PMs to run student interviews and turn insights into clean mobile workflows.",
      "https://example.com/looma-labs",
    ).lastInsertRowid,
  );
  insertRole.run(
    companies["Kestrel Motion"],
    "Kestrel Motion",
    "Embedded Firmware Co-op",
    "Electrical & Hardware",
    "Year 2 · Sem 4",
    "On-site",
    "Waterloo, ON",
    30,
    "C, PCB Design, STM32, Oscilloscope, Git",
    "Help test next-gen smart actuator firmware and bring up evaluation boards in the lab.",
    "https://example.com/kestrel-motion/firmware",
  );

  // Pre-seeded Mutual Match: Maya Patel <-> Northstar Cloud Backend Co-op
  insertInterest.run(students["Maya Patel"], rBackend, 1, 1);
  insertMessage.run(
    students["Maya Patel"],
    rBackend,
    companies["Northstar Cloud"],
    "Northstar Cloud",
    "Hi Maya! We loved your campus transit tracker project. Would you be free for a quick 20-minute chat this week about our Backend Engineering Co-op?",
  );
  insertMessage.run(
    students["Maya Patel"],
    rBackend,
    students["Maya Patel"],
    "Maya Patel",
    "Hi team — thank you! I'd love to chat. I'm free Thursday afternoon or Friday morning.",
  );

  // One-sided warm signals so both perspectives see action immediately
  insertInterest.run(students["Maya Patel"], rMl, 0, 1); // Veridian interested in Maya
  insertInterest.run(students["Priya Nair"], rFrontend, 1, 0); // Priya applied to Northstar Frontend
  insertInterest.run(students["Devon Brooks"], rMl, 1, 1); // Mutual match Devon <-> Veridian
  insertInterest.run(students["Sofia Alvarez"], rUx, 1, 0); // Sofia interested in Looma
  insertInterest.run(students["Liam Chen"], rRobotics, 0, 1); // Kestrel invited Liam
}

initSchema();
seedIfEmpty();

// --- HTTP helpers ---

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function isSecureReq(req) {
  return IS_PROD || req?.headers?.["x-forwarded-proto"] === "https";
}

function setSessionCookie(res, token, req) {
  const secure = isSecureReq(req) ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${60 * 60 * 24 * 14}`,
  );
}

function clearSessionCookie(res, req) {
  const secure = isSecureReq(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`);
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJson(req, maxBytes = 8_000_000) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function getAuthUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.role, u.email, u.name, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .get(token);
  if (!row) return null;
  return { ...row, token };
}

function notifyUser(userId, kind, title, body = "", targetTab = "matches") {
  if (!userId) return;
  try {
    db.prepare(
      `INSERT INTO notifications (user_id, kind, title, body, target_tab)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(userId, kind, title, body, targetTab);
  } catch {
    // Do not fail main action if notification insert fails
  }
}

function getStudentProfile(userId) {
  return (
    db
      .prepare(
        `SELECT u.id, u.name, u.email, p.school, p.area, p.term, p.work_mode, p.location,
                p.gpa, p.skills, p.bio, p.resume_url, p.resume_filename, p.portfolio_url, p.updated_at
         FROM users u
         LEFT JOIN student_profiles p ON p.user_id = u.id
         WHERE u.id = ? AND u.role = 'student'`,
      )
      .get(userId) || null
  );
}

// --- API Router ---

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method || "GET";

  // Health check for hosting platforms
  if (method === "GET" && p === "/api/health") {
    return sendJson(res, 200, { status: "ok", emailConfigured: isEmailConfigured() });
  }

  // Meta options (built-in areas + any custom areas added by users)
  if (method === "GET" && p === "/api/meta") {
    const customRows = db
      .prepare("SELECT area FROM student_profiles UNION SELECT area FROM roles")
      .all();
    const mergedAreas = [...new Set([...AREAS, ...customRows.map((r) => r.area).filter(Boolean)])];
    return sendJson(res, 200, { areas: mergedAreas, terms: TERMS, modes: MODES, demoEnabled: ENABLE_DEMO });
  }

  // Register
  if (method === "POST" && p === "/api/auth/register") {
    const body = await readJson(req);
    const role = body.role === "company" ? "company" : "student";
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const name = String(body.name || "").trim();

    if (!email || !email.includes("@")) {
      return sendJson(res, 400, { error: "Please enter a valid email address." });
    }
    if (password.length < 6) {
      return sendJson(res, 400, { error: "Password must be at least 6 characters." });
    }
    if (!name) {
      return sendJson(res, 400, { error: role === "company" ? "Company name is required." : "Full name is required." });
    }

    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      return sendJson(res, 409, { error: "An account with that email already exists." });
    }

    const { hash, salt } = hashPassword(password);
    const userRes = db
      .prepare("INSERT INTO users (role, email, password_hash, salt, name) VALUES (?, ?, ?, ?, ?)")
      .run(role, email, hash, salt, name);
    const userId = Number(userRes.lastInsertRowid);

    if (role === "student") {
      db.prepare(
        `INSERT INTO student_profiles (user_id, school, area, term, work_mode, skills)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        userId,
        String(body.school || "").trim(),
        cleanArea(body.area, AREAS[0]),
        TERMS.includes(body.term) ? body.term : TERMS[0],
        MODES.includes(body.work_mode) ? body.work_mode : MODES[0],
        String(body.skills || "").trim(),
      );
    }

    const token = crypto.randomBytes(24).toString("hex");
    db.prepare("INSERT INTO sessions (token, user_id) VALUES (?, ?)").run(token, userId);
    setSessionCookie(res, token, req);

    const user = { id: userId, role, email, name };
    const profile = role === "student" ? getStudentProfile(userId) : null;
    return sendJson(res, 201, { user, profile });
  }

  // Login
  if (method === "POST" && p === "/api/auth/login") {
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const userRow = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!userRow || !verifyPassword(password, userRow.salt, userRow.password_hash)) {
      return sendJson(res, 401, { error: "Invalid email or password." });
    }

    const token = crypto.randomBytes(24).toString("hex");
    db.prepare("INSERT INTO sessions (token, user_id) VALUES (?, ?)").run(token, userRow.id);
    setSessionCookie(res, token, req);

    const user = { id: userRow.id, role: userRow.role, email: userRow.email, name: userRow.name };
    const profile = user.role === "student" ? getStudentProfile(user.id) : null;
    return sendJson(res, 200, { user, profile });
  }

  // Logout
  if (method === "POST" && p === "/api/auth/logout") {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE]) {
      db.prepare("DELETE FROM sessions WHERE token = ?").run(cookies[SESSION_COOKIE]);
    }
    clearSessionCookie(res, req);
    return sendJson(res, 200, { ok: true });
  }

  // Forgot password: request 6-digit reset code (valid 15 min)
  if (method === "POST" && p === "/api/auth/forgot-password") {
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return sendJson(res, 400, { error: "Please enter a valid email address." });
    }
    const userRow = db.prepare("SELECT id, email, name FROM users WHERE email = ?").get(email);
    if (!userRow) {
      return sendJson(res, 404, { error: "No account found with that email address." });
    }
    // Invalidate older unused codes for this user
    db.prepare("UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0").run(userRow.id);
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = Date.now() + 15 * 60 * 1000;
    db.prepare("INSERT INTO password_resets (user_id, code, expires_at) VALUES (?, ?, ?)").run(
      userRow.id,
      code,
      expiresAt,
    );
    const mailResult = await sendPasswordResetEmail({ to: userRow.email, name: userRow.name, code });
    return sendJson(res, 200, {
      ok: true,
      emailSent: mailResult.sent,
      message: mailResult.sent
        ? "We sent a 6-digit reset code to your email (valid for 15 minutes)."
        : IS_PROD
          ? "Reset code generated. Configure EMAIL_API_KEY on the server to send emails."
          : "Reset code generated (valid for 15 minutes).",
      ...(!IS_PROD && !mailResult.sent ? { previewCode: code } : {}),
    });
  }

  // Reset password with 6-digit code
  if (method === "POST" && p === "/api/auth/reset-password") {
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const code = String(body.code || "").trim();
    const newPassword = String(body.newPassword || "");

    if (!email || !code) {
      return sendJson(res, 400, { error: "Email and 6-digit reset code are required." });
    }
    if (newPassword.length < 6) {
      return sendJson(res, 400, { error: "New password must be at least 6 characters." });
    }
    const userRow = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (!userRow) {
      return sendJson(res, 404, { error: "No account found with that email." });
    }
    const resetRow = db
      .prepare(
        `SELECT * FROM password_resets
         WHERE user_id = ? AND code = ? AND used = 0
         ORDER BY id DESC LIMIT 1`,
      )
      .get(userRow.id, code);
    if (!resetRow || Date.now() > resetRow.expires_at) {
      return sendJson(res, 400, { error: "Invalid or expired reset code." });
    }

    const { hash, salt } = hashPassword(newPassword);
    db.prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?").run(hash, salt, userRow.id);
    db.prepare("UPDATE password_resets SET used = 1 WHERE id = ?").run(resetRow.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userRow.id);
    return sendJson(res, 200, { ok: true, message: "Password updated! You can now sign in." });
  }

  // Current user
  if (method === "GET" && p === "/api/auth/me") {
    const user = getAuthUser(req);
    if (!user) return sendJson(res, 200, { user: null, profile: null });
    const profile = user.role === "student" ? getStudentProfile(user.id) : null;
    return sendJson(res, 200, {
      user: { id: user.id, role: user.role, email: user.email, name: user.name },
      profile,
    });
  }

  // Protected routes below
  const user = getAuthUser(req);
  if (!user) {
    return sendJson(res, 401, { error: "Please sign in first." });
  }

  // Update student profile & links
  if (method === "PUT" && p === "/api/profile") {
    if (user.role !== "student") {
      return sendJson(res, 403, { error: "Only student accounts have a student profile." });
    }
    const body = await readJson(req);
    const name = String(body.name || user.name).trim() || user.name;
    const school = String(body.school || "").trim();
    const area = cleanArea(body.area, AREAS[0]);
    const term = TERMS.includes(body.term) ? body.term : TERMS[0];
    const work_mode = MODES.includes(body.work_mode) ? body.work_mode : MODES[0];
    const location = String(body.location || "").trim();
    const gpaRaw = body.gpa === "" || body.gpa == null ? null : Number(body.gpa);
    const gpa = gpaRaw != null && Number.isFinite(gpaRaw) ? Math.min(4.0, Math.max(0, Math.round(gpaRaw * 100) / 100)) : null;
    const skills = String(body.skills || "").trim();
    const bio = String(body.bio || "").trim();
    const resume_url = safeUrl(body.resume_url);
    const portfolio_url = safeUrl(body.portfolio_url);

    db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, user.id);
    db.prepare(
      `INSERT INTO student_profiles
       (user_id, school, area, term, work_mode, location, gpa, skills, bio, resume_url, portfolio_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         school = excluded.school,
         area = excluded.area,
         term = excluded.term,
         work_mode = excluded.work_mode,
         location = excluded.location,
         gpa = excluded.gpa,
         skills = excluded.skills,
         bio = excluded.bio,
         resume_url = excluded.resume_url,
         portfolio_url = excluded.portfolio_url,
         updated_at = datetime('now')`,
    ).run(user.id, school, area, term, work_mode, location, gpa, skills, bio, resume_url, portfolio_url);

    return sendJson(res, 200, {
      user: { id: user.id, role: user.role, email: user.email, name },
      profile: getStudentProfile(user.id),
    });
  }

  // Upload or remove resume file (PDF, DOC, DOCX, max 5 MB)
  if (method === "POST" && p === "/api/profile/resume") {
    if (user.role !== "student") {
      return sendJson(res, 403, { error: "Only student accounts can upload a resume." });
    }
    const body = await readJson(req, 8_000_000);
    const originalName = String(body.filename || "resume.pdf").replace(/[/\\:*?"<>|]/g, "_").slice(0, 120);
    const ext = path.extname(originalName).toLowerCase();
    const allowedExts = {
      ".pdf": "application/pdf",
      ".doc": "application/msword",
      ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
    if (!allowedExts[ext]) {
      return sendJson(res, 400, { error: "Please upload a PDF, DOC, or DOCX file." });
    }
    const base64Data = String(body.data || "").replace(/^data:[^;]+;base64,/, "");
    if (!base64Data) {
      return sendJson(res, 400, { error: "No file data received." });
    }
    const buf = Buffer.from(base64Data, "base64");
    if (buf.length === 0 || buf.length > MAX_RESUME_BYTES) {
      return sendJson(res, 400, { error: "Resume file must be smaller than 5 MB." });
    }

    // Remove previous uploaded file if it belongs to this user
    const prev = db.prepare("SELECT resume_url FROM student_profiles WHERE user_id = ?").get(user.id);
    if (prev?.resume_url?.startsWith("/api/resumes/")) {
      const oldFile = path.basename(prev.resume_url);
      if (oldFile.startsWith(`resume-${user.id}-`)) {
        fs.rmSync(path.join(UPLOADS_DIR, oldFile), { force: true });
      }
    }

    const storedName = `resume-${user.id}-${crypto.randomBytes(6).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, storedName), buf);
    const resumeUrl = `/api/resumes/${storedName}`;

    db.prepare(
      `UPDATE student_profiles
       SET resume_url = ?, resume_filename = ?, updated_at = datetime('now')
       WHERE user_id = ?`,
    ).run(resumeUrl, originalName, user.id);

    return sendJson(res, 200, { profile: getStudentProfile(user.id) });
  }

  if (method === "DELETE" && p === "/api/profile/resume") {
    if (user.role !== "student") {
      return sendJson(res, 403, { error: "Student access only." });
    }
    const prev = db.prepare("SELECT resume_url FROM student_profiles WHERE user_id = ?").get(user.id);
    if (prev?.resume_url?.startsWith("/api/resumes/")) {
      const oldFile = path.basename(prev.resume_url);
      if (oldFile.startsWith(`resume-${user.id}-`)) {
        fs.rmSync(path.join(UPLOADS_DIR, oldFile), { force: true });
      }
    }
    db.prepare(
      "UPDATE student_profiles SET resume_url = '', resume_filename = '', updated_at = datetime('now') WHERE user_id = ?",
    ).run(user.id);
    return sendJson(res, 200, { profile: getStudentProfile(user.id) });
  }

  // Serve uploaded resume file (requires signed-in session)
  const resumeGet = p.match(/^\/api\/resumes\/([a-zA-Z0-9._-]+)$/);
  if (method === "GET" && resumeGet) {
    const filename = path.basename(resumeGet[1]);
    const filePath = path.join(UPLOADS_DIR, filename);
    if (!filePath.startsWith(UPLOADS_DIR) || !fs.existsSync(filePath)) {
      return sendJson(res, 404, { error: "Resume file not found." });
    }
    const ext = path.extname(filename).toLowerCase();
    const mimeMap = {
      ".pdf": "application/pdf",
      ".doc": "application/msword",
      ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
    const row = db
      .prepare("SELECT resume_filename FROM student_profiles WHERE resume_url = ?")
      .get(`/api/resumes/${filename}`);
    const downloadName = (row?.resume_filename || filename).replace(/"/g, "");
    const buf = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": mimeMap[ext] || "application/octet-stream",
      "Content-Disposition": `inline; filename="${downloadName}"`,
      "Cache-Control": "private, max-age=300",
    });
    return res.end(buf);
  }

  // Live external web jobs ranked against student profile (from Remotive & Arbeitnow)
  if (method === "GET" && p === "/api/external-jobs") {
    const force = url.searchParams.get("refresh") === "1";
    const feed = await getExternalJobs({ force });
    const profile = user.role === "student" ? getStudentProfile(user.id) : null;

    const scored = feed.jobs.map((job) => {
      const target = profile || { area: job.area, term: job.term, work_mode: job.work_mode, skills: job.skills };
      const match = computeMatch(target, job);
      return { ...job, match };
    });

    scored.sort(
      (a, b) =>
        Number(b.is_canada) - Number(a.is_canada) ||
        Number(b.is_early_career) - Number(a.is_early_career) ||
        b.match.score - a.match.score,
    );

    return sendJson(res, 200, {
      jobs: scored,
      sources: feed.sources,
      cached: feed.cached,
      fetchedAt: feed.fetchedAt,
    });
  }

  // Student: Discover roles ranked against their profile
  if (method === "GET" && p === "/api/roles") {
    const profile = user.role === "student" ? getStudentProfile(user.id) : null;
    const rows = db
      .prepare(
        `SELECT r.*,
                COALESCE(i.student_interested, 0) AS student_interested,
                COALESCE(i.company_interested, 0) AS company_interested
         FROM roles r
         LEFT JOIN interests i ON i.role_id = r.id AND i.student_user_id = ?
         ORDER BY r.created_at DESC`,
      )
      .all(user.role === "student" ? user.id : -1);

    const enriched = rows.map((r) => {
      const target = profile || { area: r.area, term: r.term, work_mode: r.work_mode, skills: r.skills };
      const match = computeMatch(target, r);
      const isMatch = r.student_interested === 1 && r.company_interested === 1;
      return {
        ...r,
        student_interested: Boolean(r.student_interested),
        company_interested: Boolean(r.company_interested),
        is_match: isMatch,
        match,
      };
    });
    enriched.sort((a, b) => b.match.score - a.match.score || Number(b.company_interested) - Number(a.company_interested));
    return sendJson(res, 200, { roles: enriched });
  }

  // Company: List own roles with counts
  if (method === "GET" && p === "/api/my-roles") {
    if (user.role !== "company") return sendJson(res, 403, { error: "Company access only." });
    const rows = db
      .prepare(
        `SELECT r.*,
                (SELECT COUNT(*) FROM interests i WHERE i.role_id = r.id AND i.student_interested = 1) AS interested_count,
                (SELECT COUNT(*) FROM interests i WHERE i.role_id = r.id AND i.student_interested = 1 AND i.company_interested = 1) AS match_count
         FROM roles r
         WHERE r.company_user_id = ?
         ORDER BY r.created_at DESC`,
      )
      .all(user.id);
    return sendJson(res, 200, { roles: rows });
  }

  // Company: Create a role
  if (method === "POST" && p === "/api/roles") {
    if (user.role !== "company") return sendJson(res, 403, { error: "Only company accounts can post roles." });
    const body = await readJson(req);
    const title = String(body.title || "").trim();
    if (!title) return sendJson(res, 400, { error: "Role title is required." });

    const area = cleanArea(body.area, AREAS[0]);
    const term = TERMS.includes(body.term) ? body.term : TERMS[0];
    const work_mode = MODES.includes(body.work_mode) ? body.work_mode : MODES[0];
    const location = String(body.location || "").trim();
    const payRaw = body.hourly_pay === "" || body.hourly_pay == null ? null : Number(body.hourly_pay);
    const hourly_pay = payRaw != null && Number.isFinite(payRaw) ? Math.max(0, payRaw) : null;
    const skills = String(body.skills || "").trim();
    const summary = String(body.summary || "").trim();
    const website_url = safeUrl(body.website_url);

    const resInsert = db
      .prepare(
        `INSERT INTO roles
         (company_user_id, company_name, title, area, term, work_mode, location, hourly_pay, skills, summary, website_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(user.id, user.name, title, area, term, work_mode, location, hourly_pay, skills, summary, website_url);

    const created = db.prepare("SELECT * FROM roles WHERE id = ?").get(resInsert.lastInsertRowid);
    return sendJson(res, 201, { role: created });
  }

  // Company: Update or delete own role
  const roleMatch = p.match(/^\/api\/roles\/(\d+)$/);
  if (roleMatch && (method === "PUT" || method === "DELETE")) {
    if (user.role !== "company") return sendJson(res, 403, { error: "Company access only." });
    const roleId = Number(roleMatch[1]);
    const existing = db.prepare("SELECT * FROM roles WHERE id = ?").get(roleId);
    if (!existing) return sendJson(res, 404, { error: "Role not found." });
    if (existing.company_user_id !== user.id) return sendJson(res, 403, { error: "You can only manage your own roles." });

    if (method === "DELETE") {
      db.prepare("DELETE FROM roles WHERE id = ?").run(roleId);
      return sendJson(res, 200, { ok: true });
    }

    const body = await readJson(req);
    const title = String(body.title ?? existing.title).trim() || existing.title;
    const area = cleanArea(body.area, existing.area);
    const term = TERMS.includes(body.term) ? body.term : existing.term;
    const work_mode = MODES.includes(body.work_mode) ? body.work_mode : existing.work_mode;
    const location = String(body.location ?? existing.location).trim();
    const payRaw = body.hourly_pay === "" || body.hourly_pay == null ? null : Number(body.hourly_pay);
    const hourly_pay = payRaw != null && Number.isFinite(payRaw) ? Math.max(0, payRaw) : null;
    const skills = String(body.skills ?? existing.skills).trim();
    const summary = String(body.summary ?? existing.summary).trim();
    const website_url = safeUrl(body.website_url ?? existing.website_url);

    db.prepare(
      `UPDATE roles
       SET title = ?, area = ?, term = ?, work_mode = ?, location = ?, hourly_pay = ?, skills = ?, summary = ?, website_url = ?
       WHERE id = ?`,
    ).run(title, area, term, work_mode, location, hourly_pay, skills, summary, website_url, roleId);

    const updated = db.prepare("SELECT * FROM roles WHERE id = ?").get(roleId);
    return sendJson(res, 200, { role: updated });
  }

  // Company: Discover students ranked against a chosen company role
  if (method === "GET" && p === "/api/students") {
    if (user.role !== "company") return sendJson(res, 403, { error: "Company access only." });
    const roleIdParam = Number(url.searchParams.get("roleId") || 0);
    const myRoles = db.prepare("SELECT * FROM roles WHERE company_user_id = ? ORDER BY created_at DESC").all(user.id);
    const activeRole = myRoles.find((r) => r.id === roleIdParam) || myRoles[0] || null;

    const students = db
      .prepare(
        `SELECT u.id, u.name, u.email, p.school, p.area, p.term, p.work_mode, p.location,
                p.gpa, p.skills, p.bio, p.resume_url, p.portfolio_url,
                COALESCE(i.student_interested, 0) AS student_interested,
                COALESCE(i.company_interested, 0) AS company_interested
         FROM users u
         JOIN student_profiles p ON p.user_id = u.id
         LEFT JOIN interests i ON i.student_user_id = u.id AND i.role_id = ?
         WHERE u.role = 'student'
         ORDER BY u.name ASC`,
      )
      .all(activeRole ? activeRole.id : -1);

    const enriched = students.map((s) => {
      const target = activeRole || { area: s.area, term: s.term, work_mode: s.work_mode, skills: s.skills };
      const match = computeMatch(target, s);
      const isMatch = s.student_interested === 1 && s.company_interested === 1;
      return {
        ...s,
        student_interested: Boolean(s.student_interested),
        company_interested: Boolean(s.company_interested),
        is_match: isMatch,
        match,
      };
    });
    enriched.sort((a, b) => b.match.score - a.match.score || Number(b.student_interested) - Number(a.student_interested));
    return sendJson(res, 200, { activeRole, myRoles, students: enriched });
  }

  // Toggle interest (Student -> Role OR Company -> Student for a Role)
  if (method === "POST" && p === "/api/interests") {
    const body = await readJson(req);
    const roleId = Number(body.roleId);
    const role = db.prepare("SELECT * FROM roles WHERE id = ?").get(roleId);
    if (!role) return sendJson(res, 404, { error: "Role not found." });

    let studentUserId;
    if (user.role === "student") {
      studentUserId = user.id;
    } else {
      if (role.company_user_id !== user.id) {
        return sendJson(res, 403, { error: "You can only invite students to your own roles." });
      }
      studentUserId = Number(body.studentUserId);
      const studentExists = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'student'").get(studentUserId);
      if (!studentExists) return sendJson(res, 404, { error: "Student not found." });
    }

    const interestedVal = body.interested === false ? 0 : 1;
    const existing = db
      .prepare("SELECT * FROM interests WHERE student_user_id = ? AND role_id = ?")
      .get(studentUserId, roleId);

    if (existing) {
      if (user.role === "student") {
        db.prepare(
          "UPDATE interests SET student_interested = ?, updated_at = datetime('now') WHERE id = ?",
        ).run(interestedVal, existing.id);
      } else {
        db.prepare(
          "UPDATE interests SET company_interested = ?, updated_at = datetime('now') WHERE id = ?",
        ).run(interestedVal, existing.id);
      }
    } else {
      db.prepare(
        `INSERT INTO interests (student_user_id, role_id, student_interested, company_interested)
         VALUES (?, ?, ?, ?)`,
      ).run(
        studentUserId,
        roleId,
        user.role === "student" ? interestedVal : 0,
        user.role === "company" ? interestedVal : 0,
      );
    }

    const updated = db
      .prepare("SELECT * FROM interests WHERE student_user_id = ? AND role_id = ?")
      .get(studentUserId, roleId);
    const is_match = updated.student_interested === 1 && updated.company_interested === 1;
    if (interestedVal === 1) {
      const recipientId = user.role === "student" ? role.company_user_id : studentUserId;
      if (is_match) {
        notifyUser(
          studentUserId,
          "match",
          `Mutual match with ${role.company_name}!`,
          `Chat is now unlocked for ${role.title}.`,
          "matches",
        );
        notifyUser(
          role.company_user_id,
          "match",
          `Mutual match unlocked!`,
          `You matched for ${role.title}. Say hello in chat.`,
          "matches",
        );
        const sUser = db.prepare("SELECT email, name FROM users WHERE id = ?").get(studentUserId);
        const cUser = db.prepare("SELECT email, name FROM users WHERE id = ?").get(role.company_user_id);
        if (sUser) sendMatchEmail({ to: sUser.email, name: sUser.name, roleTitle: role.title, partnerName: role.company_name });
        if (cUser) sendMatchEmail({ to: cUser.email, name: cUser.name, roleTitle: role.title, partnerName: sUser?.name || "a student" });
      } else {
        notifyUser(
          recipientId,
          "interest",
          user.role === "student" ? `${user.name} is interested in ${role.title}` : `${role.company_name} invited you to ${role.title}`,
          "Open Matches & Chat to accept and start talking.",
          "matches",
        );
      }
    }
    return sendJson(res, 200, {
      student_interested: Boolean(updated.student_interested),
      company_interested: Boolean(updated.company_interested),
      is_match,
    });
  }

  // Matches & pending connections
  if (method === "GET" && p === "/api/matches") {
    if (user.role === "student") {
      const rows = db
        .prepare(
          `SELECT i.student_user_id, i.role_id, i.student_interested, i.company_interested, i.updated_at,
                  r.title AS role_title, r.company_name, r.area, r.term, r.work_mode, r.location, r.hourly_pay, r.website_url,
                  (SELECT body FROM messages m WHERE m.student_user_id = i.student_user_id AND m.role_id = i.role_id ORDER BY m.id DESC LIMIT 1) AS last_message,
                  (SELECT COUNT(*) FROM messages m WHERE m.student_user_id = i.student_user_id AND m.role_id = i.role_id) AS message_count
           FROM interests i
           JOIN roles r ON r.id = i.role_id
           WHERE i.student_user_id = ? AND (i.student_interested = 1 OR i.company_interested = 1)
           ORDER BY (i.student_interested = 1 AND i.company_interested = 1) DESC, i.updated_at DESC`,
        )
        .all(user.id);
      return sendJson(res, 200, {
        items: rows.map((r) => ({
          ...r,
          student_interested: Boolean(r.student_interested),
          company_interested: Boolean(r.company_interested),
          is_match: r.student_interested === 1 && r.company_interested === 1,
        })),
      });
    } else {
      const rows = db
        .prepare(
          `SELECT i.student_user_id, i.role_id, i.student_interested, i.company_interested, i.updated_at,
                  r.title AS role_title, r.company_name,
                  u.name AS student_name, p.school, p.area, p.term, p.work_mode, p.location, p.gpa, p.resume_url, p.portfolio_url,
                  (SELECT body FROM messages m WHERE m.student_user_id = i.student_user_id AND m.role_id = i.role_id ORDER BY m.id DESC LIMIT 1) AS last_message,
                  (SELECT COUNT(*) FROM messages m WHERE m.student_user_id = i.student_user_id AND m.role_id = i.role_id) AS message_count
           FROM interests i
           JOIN roles r ON r.id = i.role_id
           JOIN users u ON u.id = i.student_user_id
           JOIN student_profiles p ON p.user_id = u.id
           WHERE r.company_user_id = ? AND (i.student_interested = 1 OR i.company_interested = 1)
           ORDER BY (i.student_interested = 1 AND i.company_interested = 1) DESC, i.updated_at DESC`,
        )
        .all(user.id);
      return sendJson(res, 200, {
        items: rows.map((r) => ({
          ...r,
          student_interested: Boolean(r.student_interested),
          company_interested: Boolean(r.company_interested),
          is_match: r.student_interested === 1 && r.company_interested === 1,
        })),
      });
    }
  }

  // Chat messages for a mutual match
  const msgMatch = p.match(/^\/api\/messages\/(\d+)\/(\d+)$/);
  if (msgMatch && (method === "GET" || method === "POST")) {
    const studentUserId = Number(msgMatch[1]);
    const roleId = Number(msgMatch[2]);
    const role = db.prepare("SELECT * FROM roles WHERE id = ?").get(roleId);
    if (!role) return sendJson(res, 404, { error: "Role not found." });

    const allowed =
      (user.role === "student" && user.id === studentUserId) ||
      (user.role === "company" && role.company_user_id === user.id);
    if (!allowed) return sendJson(res, 403, { error: "Not authorized for this conversation." });

    const interest = db
      .prepare("SELECT * FROM interests WHERE student_user_id = ? AND role_id = ?")
      .get(studentUserId, roleId);
    const isMatch = interest && interest.student_interested === 1 && interest.company_interested === 1;
    if (!isMatch) {
      return sendJson(res, 403, { error: "Chat unlocks once both the student and company mutually match." });
    }

    if (method === "GET") {
      const messages = db
        .prepare(
          `SELECT id, sender_user_id, sender_name, body, created_at
           FROM messages
           WHERE student_user_id = ? AND role_id = ?
           ORDER BY id ASC`,
        )
        .all(studentUserId, roleId);
      return sendJson(res, 200, { messages });
    }

    const body = await readJson(req);
    const text = String(body.body || "").trim();
    if (!text) return sendJson(res, 400, { error: "Message cannot be empty." });
    if (text.length > 2000) return sendJson(res, 400, { error: "Message is too long (max 2000 characters)." });

    const inserted = db
      .prepare(
        `INSERT INTO messages (student_user_id, role_id, sender_user_id, sender_name, body)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(studentUserId, roleId, user.id, user.name, text);

    const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(inserted.lastInsertRowid);
    const otherUserId = user.role === "student" ? role.company_user_id : studentUserId;
    notifyUser(otherUserId, "message", `New message from ${user.name}`, text.slice(0, 100), "matches");
    return sendJson(res, 201, { message: msg });
  }

  // Notifications
  if (method === "GET" && p === "/api/notifications") {
    const items = db
      .prepare(
        `SELECT id, kind, title, body, target_tab, is_read, created_at
         FROM notifications
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT 25`,
      )
      .all(user.id);
    const unread = db
      .prepare("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0")
      .get(user.id).c;
    return sendJson(res, 200, {
      unread,
      items: items.map((n) => ({ ...n, is_read: Boolean(n.is_read) })),
    });
  }

  if (method === "POST" && p === "/api/notifications/read") {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(user.id);
    return sendJson(res, 200, { ok: true, unread: 0 });
  }

  // Interview scheduling inside mutual matches
  const ivListMatch = p.match(/^\/api\/interviews\/(\d+)\/(\d+)$/);
  if (ivListMatch && (method === "GET" || method === "POST")) {
    const studentUserId = Number(ivListMatch[1]);
    const roleId = Number(ivListMatch[2]);
    const role = db.prepare("SELECT * FROM roles WHERE id = ?").get(roleId);
    if (!role) return sendJson(res, 404, { error: "Role not found." });

    const allowed =
      (user.role === "student" && user.id === studentUserId) ||
      (user.role === "company" && role.company_user_id === user.id);
    if (!allowed) return sendJson(res, 403, { error: "Not authorized." });

    const interest = db
      .prepare("SELECT * FROM interests WHERE student_user_id = ? AND role_id = ?")
      .get(studentUserId, roleId);
    if (!interest || interest.student_interested !== 1 || interest.company_interested !== 1) {
      return sendJson(res, 403, { error: "Interviews unlock after a mutual match." });
    }

    if (method === "GET") {
      const interviews = db
        .prepare(
          `SELECT * FROM interviews
           WHERE student_user_id = ? AND role_id = ?
           ORDER BY id DESC`,
        )
        .all(studentUserId, roleId);
      return sendJson(res, 200, { interviews });
    }

    const body = await readJson(req);
    const scheduledFor = String(body.scheduled_for || "").trim();
    if (!scheduledFor) return sendJson(res, 400, { error: "Please pick a date and time." });
    const durationMin = Math.min(120, Math.max(15, Number(body.duration_min) || 30));
    const meetingLink = safeUrl(body.meeting_link);
    const notes = String(body.notes || "").trim().slice(0, 400);

    const ins = db
      .prepare(
        `INSERT INTO interviews
         (student_user_id, role_id, proposed_by_user_id, scheduled_for, duration_min, meeting_link, notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed')`,
      )
      .run(studentUserId, roleId, user.id, scheduledFor, durationMin, meetingLink, notes);

    const created = db.prepare("SELECT * FROM interviews WHERE id = ?").get(ins.lastInsertRowid);
    const formatted = scheduledFor.replace("T", " ");
    db.prepare(
      `INSERT INTO messages (student_user_id, role_id, sender_user_id, sender_name, body)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      studentUserId,
      roleId,
      user.id,
      user.name,
      `Proposed an interview for ${formatted} (${durationMin} min)${meetingLink ? ` · ${meetingLink}` : ""}.`,
    );

    const otherUserId = user.role === "student" ? role.company_user_id : studentUserId;
    notifyUser(otherUserId, "interview", `Interview proposed by ${user.name}`, `${formatted} (${durationMin} min)`, "matches");
    const otherUser = db.prepare("SELECT email, name FROM users WHERE id = ?").get(otherUserId);
    if (otherUser) {
      sendInterviewEmail({
        to: otherUser.email,
        name: otherUser.name,
        roleTitle: role.title,
        partnerName: user.name,
        scheduledFor,
        durationMin,
        meetingLink,
        status: "proposed",
      });
    }
    return sendJson(res, 201, { interview: created });
  }

  const ivActionMatch = p.match(/^\/api\/interviews\/(\d+)$/);
  if (ivActionMatch && method === "PUT") {
    const ivId = Number(ivActionMatch[1]);
    const iv = db.prepare("SELECT * FROM interviews WHERE id = ?").get(ivId);
    if (!iv) return sendJson(res, 404, { error: "Interview not found." });
    const role = db.prepare("SELECT * FROM roles WHERE id = ?").get(iv.role_id);
    const allowed =
      (user.role === "student" && user.id === iv.student_user_id) ||
      (user.role === "company" && role && role.company_user_id === user.id);
    if (!allowed) return sendJson(res, 403, { error: "Not authorized." });

    const body = await readJson(req);
    const status = body.status === "confirmed" ? "confirmed" : body.status === "cancelled" ? "cancelled" : null;
    if (!status) return sendJson(res, 400, { error: "Invalid interview status." });

    db.prepare("UPDATE interviews SET status = ? WHERE id = ?").run(status, ivId);
    const updated = db.prepare("SELECT * FROM interviews WHERE id = ?").get(ivId);
    const label = status === "confirmed" ? "Confirmed" : "Cancelled";
    db.prepare(
      `INSERT INTO messages (student_user_id, role_id, sender_user_id, sender_name, body)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(iv.student_user_id, iv.role_id, user.id, user.name, `${label} the interview for ${iv.scheduled_for.replace("T", " ")}.`);

    const otherUserId = user.role === "student" ? role.company_user_id : iv.student_user_id;
    notifyUser(otherUserId, "interview", `Interview ${status}`, `${user.name} ${status} ${iv.scheduled_for.replace("T", " ")}.`, "matches");
    const otherUser = db.prepare("SELECT email, name FROM users WHERE id = ?").get(otherUserId);
    if (otherUser) {
      sendInterviewEmail({
        to: otherUser.email,
        name: otherUser.name,
        roleTitle: role.title,
        partnerName: user.name,
        scheduledFor: iv.scheduled_for,
        durationMin: iv.duration_min,
        meetingLink: iv.meeting_link,
        status,
      });
    }
    return sendJson(res, 200, { interview: updated });
  }

  // Market overview stats
  if (method === "GET" && p === "/api/overview") {
    const totalRoles = db.prepare("SELECT COUNT(*) AS c FROM roles").get().c;
    const totalStudents = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'student'").get().c;
    const totalMatches = db
      .prepare("SELECT COUNT(*) AS c FROM interests WHERE student_interested = 1 AND company_interested = 1")
      .get().c;
    const totalMessages = db.prepare("SELECT COUNT(*) AS c FROM messages").get().c;

    const rolesByArea = db.prepare("SELECT area, COUNT(*) AS c FROM roles GROUP BY area").all();
    const studentsByArea = db.prepare("SELECT area, COUNT(*) AS c FROM student_profiles GROUP BY area").all();

    const activeAreas = [
      ...new Set([
        ...rolesByArea.map((r) => r.area),
        ...studentsByArea.map((s) => s.area),
        ...AREAS.slice(0, 7),
      ]),
    ].filter(Boolean);

    const byArea = activeAreas
      .map((area) => ({
        area,
        roles: rolesByArea.find((r) => r.area === area)?.c || 0,
        students: studentsByArea.find((s) => s.area === area)?.c || 0,
      }))
      .sort((a, b) => b.roles + b.students - (a.roles + a.students));

    return sendJson(res, 200, {
      totals: { totalRoles, totalStudents, totalMatches, totalMessages },
      byArea,
    });
  }

  return sendJson(res, 404, { error: "API route not found." });
}

// --- Static file server ---

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function serveStatic(req, res, url) {
  let reqPath = decodeURIComponent(url.pathname);
  if (reqPath === "/") reqPath = "/index.html";
  const resolved = path.normalize(path.join(PUBLIC_DIR, reqPath));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(resolved)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  } catch (err) {
    console.error("Server error:", err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: "Something went wrong on the server." });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Co-opBridge server running at http://${HOST}:${PORT}`);
  console.log(`SQLite database: ${DB_PATH}`);
});
