// Co-opBridge Frontend Application
// Connects to the Node + SQLite REST API in server.js

const appRoot = document.getElementById("app");
const toastRoot = document.getElementById("toast-root");

const state = {
  meta: {
    areas: [
      "Software Engineering",
      "Data & AI",
      "Mechanical & Robotics",
      "Electrical & Hardware",
      "Product & UX",
      "Finance & Analytics",
      "Biotech & Health",
    ],
    terms: ["Year 2 · Sem 3", "Year 2 · Sem 4", "Year 3", "Year 4"],
    modes: ["Hybrid", "Remote", "On-site"],
    demoEnabled: false,
  },
  user: null,
  profile: null,
  tab: "discover", // discover | profile | roles | matches | overview
  authMode: "login", // login | register | forgot
  resetEmail: "",
  resetPreviewCode: "",
  resetInfo: "",
  registerRole: "student",
  authError: "",
  roles: [],
  myRoles: [],
  activeCompanyRoleId: null,
  students: [],
  matches: [],
  selectedMatch: null, // { student_user_id, role_id }
  messages: [],
  interviews: [],
  showInterviewForm: false,
  notifications: [],
  unreadCount: 0,
  notifOpen: false,
  overview: null,
  externalJobs: [],
  externalSources: [],
  externalFetchedAt: "",
  externalLoading: false,
  externalFilters: {
    search: "",
    area: "All areas",
    onlyCanada: true,
    onlyEarlyCareer: false,
  },
  editingRole: null,
  filters: {
    search: "",
    area: "All areas",
    term: "Any term",
    onlyInterested: false,
  },
};

let chatPollTimer = null;

function stopChatPoll() {
  if (chatPollTimer) {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
  }
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "value") node.value = v;
    else if (k === "checked") node.checked = Boolean(v);
    else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function toast(message) {
  const t = el("div.toast", { class: "toast" }, message);
  toastRoot.append(t);
  setTimeout(() => t.remove(), 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
    body: options.body != null ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function scoreClass(score) {
  if (score >= 82) return "score score-high";
  if (score >= 58) return "score score-mid";
  return "score score-low";
}

function formatTime(iso) {
  if (!iso) return "";
  const d = new Date(iso.replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// --- Data loading ---

async function loadNotifications() {
  if (!state.user) return;
  try {
    const data = await api("/api/notifications");
    state.notifications = data.items || [];
    state.unreadCount = data.unread || 0;
  } catch {
    // Ignore transient errors
  }
}

function computeCompleteness(p) {
  const checks = [
    { label: "School", ok: Boolean(p?.school?.trim()) },
    { label: "Specialty area", ok: Boolean(p?.area?.trim()) },
    { label: "Skills", ok: Boolean(p?.skills?.trim()) },
    { label: "Bio / projects", ok: Boolean(p?.bio?.trim()) },
    { label: "Resume", ok: Boolean(p?.resume_url?.trim()) },
    { label: "Portfolio / GitHub", ok: Boolean(p?.portfolio_url?.trim()) },
  ];
  const done = checks.filter((c) => c.ok).length;
  return {
    percent: Math.round((done / checks.length) * 100),
    missing: checks.filter((c) => !c.ok).map((c) => c.label),
  };
}

async function loadTabData() {
  if (!state.user) return;
  try {
    await loadNotifications();
    if (state.tab === "discover") {
      if (state.user.role === "student") {
        const data = await api("/api/roles");
        state.roles = data.roles;
      } else {
        const q = state.activeCompanyRoleId ? `?roleId=${state.activeCompanyRoleId}` : "";
        const data = await api(`/api/students${q}`);
        state.myRoles = data.myRoles;
        state.activeCompanyRoleId = data.activeRole ? data.activeRole.id : null;
        state.students = data.students;
      }
      const mData = await api("/api/matches");
      state.matches = mData.items;
    } else if (state.tab === "roles" && state.user.role === "company") {
      const data = await api("/api/my-roles");
      state.myRoles = data.roles;
    } else if (state.tab === "matches") {
      const data = await api("/api/matches");
      state.matches = data.items;
      const firstMatch = state.matches.find((m) => m.is_match);
      if (!state.selectedMatch && firstMatch) {
        state.selectedMatch = { student_user_id: firstMatch.student_user_id, role_id: firstMatch.role_id };
      }
      if (state.selectedMatch) {
        const stillMatch = state.matches.find(
          (m) =>
            m.student_user_id === state.selectedMatch.student_user_id &&
            m.role_id === state.selectedMatch.role_id &&
            m.is_match,
        );
        if (stillMatch) {
          await loadMessages(state.selectedMatch.student_user_id, state.selectedMatch.role_id, false);
        } else {
          state.selectedMatch = firstMatch
            ? { student_user_id: firstMatch.student_user_id, role_id: firstMatch.role_id }
            : null;
          state.messages = [];
        }
      }
    } else if (state.tab === "overview") {
      state.overview = await api("/api/overview");
    } else if (state.tab === "webjobs") {
      await loadExternalJobs(false);
    }
  } catch (err) {
    toast(err.message);
  }
}

async function loadExternalJobs(force = false) {
  state.externalLoading = true;
  try {
    const data = await api(`/api/external-jobs${force ? "?refresh=1" : ""}`);
    state.externalJobs = data.jobs || [];
    state.externalSources = data.sources || [];
    state.externalFetchedAt = data.fetchedAt || "";
  } catch (err) {
    toast(err.message);
  } finally {
    state.externalLoading = false;
  }
}

async function loadMessages(studentUserId, roleId, rerender = true) {
  try {
    const [msgData, ivData] = await Promise.all([
      api(`/api/messages/${studentUserId}/${roleId}`),
      api(`/api/interviews/${studentUserId}/${roleId}`),
    ]);
    state.messages = msgData.messages;
    state.interviews = ivData.interviews || [];
    if (rerender) render();
    const box = document.getElementById("chat-scroll");
    if (box) box.scrollTop = box.scrollHeight;
  } catch {
    // Ignore transient poll errors
  }
}

function startChatPollIfNeeded() {
  stopChatPoll();
  if (state.user && state.tab === "matches" && state.selectedMatch) {
    chatPollTimer = setInterval(() => {
      if (state.selectedMatch) {
        loadMessages(state.selectedMatch.student_user_id, state.selectedMatch.role_id, true);
      }
    }, 3500);
  }
}

  async function switchTab(tab) {
  state.tab = tab;
  state.editingRole = null;
  state.notifOpen = false;
  state.showInterviewForm = false;
  stopChatPoll();
  await loadTabData();
  render();
  startChatPollIfNeeded();
}

// --- Auth Screen ---

function renderAreaCombo(name, value, placeholder = "Pick or type any specialty area...") {
  const listId = `area-list-${name}`;
  return [
    el("input", {
      class: "input",
      name,
      list: listId,
      required: true,
      value: value || "",
      placeholder,
      autocomplete: "off",
    }),
    el(
      "datalist",
      { id: listId },
      ...state.meta.areas.map((a) => el("option", { value: a })),
    ),
  ];
}

async function refreshMeta() {
  try {
    state.meta = await api("/api/meta");
  } catch {
    // Keep existing meta on transient errors
  }
}

function renderAuth() {
  const isRegister = state.authMode === "register";
  const isForgot = state.authMode === "forgot";

  const forgotForm = el(
    "form",
    {
      class: "panel",
      style: "padding: 0; border: none; box-shadow: none; background: transparent;",
      onsubmit: async (e) => {
        e.preventDefault();
        state.authError = "";
        state.resetInfo = "";
        const fd = new FormData(e.target);
        if (!state.resetPreviewCode) {
          const email = String(fd.get("email") || "").trim();
          try {
            const data = await api("/api/auth/forgot-password", { method: "POST", body: { email } });
            state.resetEmail = email;
            state.resetPreviewCode = data.previewCode;
            state.resetInfo = "Local preview: email delivery isn’t connected yet, so use the 6-digit code shown below.";
            render();
          } catch (err) {
            state.authError = err.message;
            render();
          }
        } else {
          try {
            const data = await api("/api/auth/reset-password", {
              method: "POST",
              body: {
                email: state.resetEmail,
                code: fd.get("code"),
                newPassword: fd.get("newPassword"),
              },
            });
            state.authMode = "login";
            state.resetEmail = "";
            state.resetPreviewCode = "";
            state.resetInfo = "";
            render();
            toast(data.message || "Password updated!");
          } catch (err) {
            state.authError = err.message;
            render();
          }
        }
      },
    },
    el("h2", { class: "panel-title", style: "margin:0;" }, "Reset your password"),
    el(
      "p",
      { class: "card-sub", style: "margin:0;" },
      state.resetPreviewCode
        ? `Enter the 6-digit code for ${state.resetEmail} and choose a new password.`
        : "Enter your account email and we’ll generate a 6-digit reset code valid for 15 minutes.",
    ),
    state.authError ? el("div", { class: "error-banner" }, state.authError) : null,
    state.resetPreviewCode
      ? el(
          "div",
          {
            style:
              "background:var(--green-soft); color:var(--green); padding:0.65rem 0.85rem; border-radius:var(--radius-sm); font-size:0.86rem;",
          },
          el("strong", {}, `Reset code (local preview): ${state.resetPreviewCode}`),
          el("div", { style: "font-size:0.76rem; opacity:0.9; margin-top:0.15rem;" }, state.resetInfo),
        )
      : null,
    !state.resetPreviewCode
      ? el(
          "div",
          { class: "field" },
          el("label", {}, "Account email"),
          el("input", { class: "input", type: "email", name: "email", required: true, value: state.resetEmail, placeholder: "you@university.edu" }),
        )
      : [
          el(
            "div",
            { class: "field" },
            el("label", {}, "6-digit reset code"),
            el("input", { class: "input", type: "text", name: "code", required: true, maxlength: 6, value: state.resetPreviewCode, placeholder: "123456" }),
          ),
          el(
            "div",
            { class: "field" },
            el("label", {}, "New password"),
            el("input", { class: "input", type: "password", name: "newPassword", required: true, minlength: 6, placeholder: "At least 6 characters" }),
          ),
        ],
    el("button", { class: "btn btn-primary", type: "submit" }, state.resetPreviewCode ? "Update Password" : "Get Reset Code"),
    el(
      "button",
      {
        type: "button",
        class: "btn btn-ghost btn-sm",
        onclick: () => {
          state.authMode = "login";
          state.authError = "";
          state.resetPreviewCode = "";
          state.resetInfo = "";
          render();
        },
      },
      "← Back to Sign In",
    ),
  );

  const form = el(
    "form",
    {
      class: "panel",
      style: "padding: 0; border: none; box-shadow: none; background: transparent;",
      onsubmit: async (e) => {
        e.preventDefault();
        state.authError = "";
        const fd = new FormData(e.target);
        const payload = Object.fromEntries(fd.entries());
        try {
          const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
          if (isRegister) payload.role = state.registerRole;
          const data = await api(endpoint, { method: "POST", body: payload });
          state.user = data.user;
          state.profile = data.profile;
          state.tab = "discover";
          state.selectedMatch = null;
          state.filters = { search: "", area: "All areas", term: "Any term", onlyInterested: false };
          await loadTabData();
          render();
          toast(isRegister ? `Welcome to Co-opBridge, ${data.user.name}!` : `Signed in as ${data.user.name}.`);
        } catch (err) {
          state.authError = err.message;
          render();
        }
      },
    },
    isRegister
      ? el(
          "div",
          { class: "segmented" },
          el(
            "button",
            {
              type: "button",
              class: state.registerRole === "student" ? "is-active" : "",
              onclick: () => {
                state.registerRole = "student";
                render();
              },
            },
            "I'm a Student",
          ),
          el(
            "button",
            {
              type: "button",
              class: state.registerRole === "company" ? "is-active" : "",
              onclick: () => {
                state.registerRole = "company";
                render();
              },
            },
            "I'm a Company",
          ),
        )
      : null,
    state.authError ? el("div", { class: "error-banner" }, state.authError) : null,
    isRegister
      ? el(
          "div",
          { class: "field" },
          el("label", {}, state.registerRole === "company" ? "Company name" : "Full name"),
          el("input", {
            class: "input",
            name: "name",
            required: true,
            placeholder: state.registerRole === "company" ? "e.g. Acme Robotics" : "e.g. Alex Rivera",
          }),
        )
      : null,
    isRegister && state.registerRole === "student"
      ? el(
          "div",
          { class: "form-grid" },
          el(
            "div",
            { class: "field" },
            el("label", {}, "School / College"),
            el("input", { class: "input", name: "school", placeholder: "e.g. Waterloo" }),
          ),
          el(
            "div",
            { class: "field" },
            el("label", {}, "Target area (or type custom)"),
            ...renderAreaCombo("area", state.meta.areas[0], "Pick or type your field..."),
          ),
          el(
            "div",
            { class: "field" },
            el("label", {}, "Current term"),
            el(
              "select",
              { class: "select", name: "term" },
              ...state.meta.terms.map((t) => el("option", { value: t }, t)),
            ),
          ),
          el(
            "div",
            { class: "field" },
            el("label", {}, "Work mode"),
            el(
              "select",
              { class: "select", name: "work_mode" },
              ...state.meta.modes.map((m) => el("option", { value: m }, m)),
            ),
          ),
        )
      : null,
    el(
      "div",
      { class: "field" },
      el("label", {}, "Email"),
      el("input", { class: "input", type: "email", name: "email", required: true, placeholder: "you@university.edu" }),
    ),
    el(
      "div",
      { class: "field" },
      el("label", {}, "Password"),
      el("input", {
        class: "input",
        type: "password",
        name: "password",
        required: true,
        minlength: 6,
        placeholder: isRegister ? "At least 6 characters" : "Enter your password",
      }),
    ),
    el("button", { class: "btn btn-primary", type: "submit" }, isRegister ? "Create Account" : "Sign In"),
    !isRegister
      ? el(
          "button",
          {
            type: "button",
            class: "btn btn-ghost btn-sm",
            style: "border:none; color:var(--accent); align-self:center; padding:0.2rem 0.5rem;",
            onclick: () => {
              state.authMode = "forgot";
              state.authError = "";
              state.resetPreviewCode = "";
              state.resetInfo = "";
              render();
            },
          },
          "Forgot password?",
        )
      : null,
  );

  async function demoLogin(email, label) {
    try {
      const data = await api("/api/auth/login", { method: "POST", body: { email, password: "demo1234" } });
      state.user = data.user;
      state.profile = data.profile;
      state.tab = "discover";
      state.selectedMatch = null;
      state.filters = { search: "", area: "All areas", term: "Any term", onlyInterested: false };
      await loadTabData();
      render();
      toast(`Signed in as ${label}.`);
    } catch (err) {
      toast(err.message);
    }
  }

  return el(
    "div",
    { class: "auth-shell" },
    el(
      "section",
      { class: "auth-hero" },
      el(
        "div",
        { class: "brand" },
        el("img", { src: "logo.svg", alt: "", class: "brand-logo" }),
        "Co-op",
        el("span", { class: "brand-accent" }, "Bridge"),
      ),
      el("h1", {}, "Match students and co-op teams by exact field, term, and skills."),
      el(
        "p",
        {},
        "Cut through a saturated co-op market. Students surface roles built for their exact semester and specialty, and companies connect directly with students who fit.",
      ),
      el(
        "div",
        { class: "hero-3d-wrap" },
        el(
          "div",
          {
            class: "hero-3d-stage",
            onpointermove: (e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const x = (e.clientX - r.left) / r.width - 0.5;
              const y = (e.clientY - r.top) / r.height - 0.5;
              e.currentTarget.style.setProperty("--ry", `${(x * 10).toFixed(2)}deg`);
              e.currentTarget.style.setProperty("--rx", `${(-y * 8).toFixed(2)}deg`);
            },
            onpointerleave: (e) => {
              e.currentTarget.style.setProperty("--ry", "0deg");
              e.currentTarget.style.setProperty("--rx", "0deg");
            },
          },
          el("div", { class: "hero-3d-grid" }),
          el(
            "div",
            { class: "hero-3d-orbit" },
            el("div", { class: "hero-3d-ring" }),
            el("div", { class: "hero-3d-hub" }, "99%", el("br"), "MATCH"),
            el("div", { class: "hero-3d-node node-student" }, el("strong", {}, "Maya Patel"), el("span", {}, "Sem 3 · Software Eng")),
            el("div", { class: "hero-3d-node node-company" }, el("strong", {}, "Northstar Cloud"), el("span", {}, "Backend Co-op · $32/hr")),
            el("div", { class: "hero-3d-node node-match" }, el("strong", {}, "Chat unlocked"), el("span", {}, "Mutual interest")),
          ),
        ),
        el("div", { class: "hero-3d-caption" }, "Move your cursor over the stage to tilt the 3D preview."),
      ),
      el(
        "div",
        { class: "auth-features" },
        el("div", { class: "auth-feature" }, el("strong", {}, "Two-sided Accounts"), el("span", {}, "Separate student & company portals backed by SQLite.")),
        el("div", { class: "auth-feature" }, el("strong", {}, "Smart Match Score"), el("span", {}, "Ranked by specialty area, term, work mode, and skills.")),
        el("div", { class: "auth-feature" }, el("strong", {}, "Mutual Match Chat"), el("span", {}, "Messaging unlocks as soon as both sides opt in.")),
        el("div", { class: "auth-feature" }, el("strong", {}, "Resume & Portfolio Links"), el("span", {}, "Attach clickable resume, GitHub, and website links.")),
      ),
    ),
    el(
      "section",
      { class: "auth-card" },
      !isForgot
        ? el(
            "div",
            { class: "segmented" },
            el(
              "button",
              {
                type: "button",
                class: !isRegister ? "is-active" : "",
                onclick: () => {
                  state.authMode = "login";
                  state.authError = "";
                  render();
                },
              },
              "Sign In",
            ),
            el(
              "button",
              {
                type: "button",
                class: isRegister ? "is-active" : "",
                onclick: () => {
                  state.authMode = "register";
                  state.authError = "";
                  render();
                },
              },
              "Create Account",
            ),
          )
        : null,
      isForgot ? forgotForm : form,
      state.meta.demoEnabled
        ? el(
            "div",
            { class: "demo-box" },
            el("span", { class: "demo-label" }, "Quick demo sign-in (try both sides)"),
            el(
              "div",
              { class: "demo-grid" },
              el(
                "button",
                { class: "demo-btn", type: "button", onclick: () => demoLogin("maya@waterloo.demo", "Maya Patel (Student)") },
                el("strong", {}, "Maya Patel"),
                el("span", {}, "Student · Software Eng"),
              ),
              el(
                "button",
                { class: "demo-btn", type: "button", onclick: () => demoLogin("hiring@northstar.demo", "Northstar Cloud (Company)") },
                el("strong", {}, "Northstar Cloud"),
                el("span", {}, "Company · 2 Open Roles"),
              ),
              el(
                "button",
                { class: "demo-btn", type: "button", onclick: () => demoLogin("devon@gatech.demo", "Devon Brooks (Student)") },
                el("strong", {}, "Devon Brooks"),
                el("span", {}, "Student · Data & AI"),
              ),
              el(
                "button",
                { class: "demo-btn", type: "button", onclick: () => demoLogin("talent@veridian.demo", "Veridian Health AI (Company)") },
                el("strong", {}, "Veridian Health AI"),
                el("span", {}, "Company · ML & Data"),
              ),
            ),
          )
        : null,
    ),
    el(
      "section",
      { class: "how-strip" },
      el(
        "div",
        { class: "how-step" },
        el("div", { class: "how-num" }, "1"),
        el("strong", {}, "Set your exact specialty & term"),
        el("span", {}, "Pick from 26+ co-op fields or type a custom one, upload your PDF resume, and list your skills."),
      ),
      el(
        "div",
        { class: "how-step" },
        el("div", { class: "how-num" }, "2"),
        el("strong", {}, "Match mutually—no cold spam"),
        el("span", {}, "Students and companies both see fit scores (%) and connect only when interest goes both ways."),
      ),
      el(
        "div",
        { class: "how-step" },
        el("div", { class: "how-num" }, "3"),
        el("strong", {}, "Chat & schedule interviews"),
        el("span", {}, "Mutual matches unlock direct messaging, notifications, and one-click interview scheduling."),
      ),
    ),
  );
}

// --- Topbar ---

function renderTopbar() {
  const matchCount = state.matches.filter((m) => m.is_match).length;
  const isStudent = state.user.role === "student";

  const tabs = isStudent
    ? [
        { id: "discover", label: "Discover Roles" },
        { id: "webjobs", label: "Web Jobs" },
        { id: "profile", label: "My Profile & Links" },
        { id: "matches", label: "Matches & Chat", badge: matchCount || null },
        { id: "overview", label: "Market Overview" },
      ]
    : [
        { id: "discover", label: "Discover Students" },
        { id: "roles", label: "My Roles" },
        { id: "matches", label: "Matches & Chat", badge: matchCount || null },
        { id: "overview", label: "Market Overview" },
      ];

  return el(
    "header",
    { class: "topbar" },
    el(
      "div",
      { class: "topbar-inner" },
      el(
        "div",
        { class: "brand" },
        el("img", { src: "logo.svg", alt: "", class: "brand-logo" }),
        "Co-op",
        el("span", { class: "brand-accent" }, "Bridge"),
      ),
      el(
        "nav",
        { class: "nav-tabs" },
        ...tabs.map((t) =>
          el(
            "button",
            {
              type: "button",
              class: "nav-tab" + (state.tab === t.id ? " is-active" : ""),
              onclick: () => switchTab(t.id),
            },
            t.label,
            t.badge ? el("span", { class: "nav-badge" }, t.badge) : null,
          ),
        ),
      ),
      el(
        "div",
        { class: "user-area" },
        el(
          "div",
          { class: "notif-wrap" },
          el(
            "button",
            {
              type: "button",
              class: "notif-btn",
              onclick: async () => {
                state.notifOpen = !state.notifOpen;
                if (state.notifOpen) await loadNotifications();
                render();
              },
            },
            "🔔",
            state.unreadCount > 0 ? el("span", { class: "notif-count" }, state.unreadCount) : null,
          ),
          state.notifOpen
            ? el(
                "div",
                { class: "notif-panel" },
                el(
                  "div",
                  { class: "notif-head" },
                  el("span", {}, "Notifications"),
                  state.unreadCount > 0
                    ? el(
                        "button",
                        {
                          type: "button",
                          class: "btn btn-ghost btn-sm",
                          style: "padding:0.2rem 0.5rem; font-size:0.74rem;",
                          onclick: async () => {
                            await api("/api/notifications/read", { method: "POST" });
                            await loadNotifications();
                            render();
                          },
                        },
                        "Mark all read",
                      )
                    : null,
                ),
                el(
                  "div",
                  { class: "notif-list" },
                  state.notifications.length === 0
                    ? el("div", { style: "padding:1rem; font-size:0.82rem; color:var(--muted); text-align:center;" }, "No notifications yet.")
                    : state.notifications.map((n) =>
                        el(
                          "button",
                          {
                            type: "button",
                            class: "notif-item" + (!n.is_read ? " is-unread" : ""),
                            onclick: async () => {
                              state.notifOpen = false;
                              await api("/api/notifications/read", { method: "POST" });
                              await switchTab(n.target_tab || "matches");
                            },
                          },
                          el("strong", {}, n.title),
                          n.body ? el("span", {}, n.body) : null,
                          el("span", { style: "font-size:0.72rem; opacity:0.75;" }, formatTime(n.created_at)),
                        ),
                      ),
                ),
              )
            : null,
        ),
        el(
          "div",
          { class: "user-pill" },
          state.user.name,
          el("span", { class: "role-chip" }, state.user.role),
        ),
        el(
          "button",
          {
            type: "button",
            class: "btn btn-ghost btn-sm",
            onclick: async () => {
              stopChatPoll();
              await api("/api/auth/logout", { method: "POST" });
              state.user = null;
              state.profile = null;
              state.matches = [];
              state.selectedMatch = null;
              state.messages = [];
              render();
              toast("Signed out.");
            },
          },
          "Sign out",
        ),
      ),
    ),
  );
}

// --- Shared filter bar ---

function renderFilterBar(isStudent) {
  const f = state.filters;
  return el(
    "div",
    { class: "toolbar" },
    el("input", {
      class: "input",
      type: "search",
      value: f.search,
      placeholder: isStudent
        ? "Search roles, companies, skills, city..."
        : "Search students, schools, skills, city...",
      oninput: (e) => {
        f.search = e.target.value;
        const container = document.getElementById("results-grid");
        if (container) container.replaceWith(renderDiscoveryGrid(isStudent));
      },
    }),
    el(
      "select",
      {
        class: "select",
        onchange: (e) => {
          f.area = e.target.value;
          const container = document.getElementById("results-grid");
          if (container) container.replaceWith(renderDiscoveryGrid(isStudent));
        },
      },
      ...["All areas", ...state.meta.areas].map((a) => {
        const opt = el("option", { value: a }, a);
        if (a === f.area) opt.selected = true;
        return opt;
      }),
    ),
    el(
      "select",
      {
        class: "select",
        onchange: (e) => {
          f.term = e.target.value;
          const container = document.getElementById("results-grid");
          if (container) container.replaceWith(renderDiscoveryGrid(isStudent));
        },
      },
      ...["Any term", ...state.meta.terms].map((t) => {
        const opt = el("option", { value: t }, t);
        if (t === f.term) opt.selected = true;
        return opt;
      }),
    ),
    el(
      "label",
      { class: "check-pill" },
      el("input", {
        type: "checkbox",
        checked: f.onlyInterested,
        onchange: (e) => {
          f.onlyInterested = e.target.checked;
          const container = document.getElementById("results-grid");
          if (container) container.replaceWith(renderDiscoveryGrid(isStudent));
        },
      }),
      isStudent ? "Companies interested in me" : "Interested students only",
    ),
  );
}

// --- Discover Grid ---

function renderDiscoveryGrid(isStudent) {
  const f = state.filters;
  const q = f.search.trim().toLowerCase();

  if (isStudent) {
    const filtered = state.roles.filter((r) => {
      if (f.area !== "All areas" && r.area !== f.area) return false;
      if (f.term !== "Any term" && r.term !== f.term) return false;
      if (f.onlyInterested && !r.company_interested) return false;
      if (q) {
        const hay = `${r.title} ${r.company_name} ${r.area} ${r.skills} ${r.location} ${r.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      return el("div", { id: "results-grid", class: "empty-state" }, "No co-op roles match those filters.");
    }

    return el(
      "div",
      { id: "results-grid", class: "grid" },
      ...filtered.map((r) => {
        const actionLabel = r.is_match
          ? "Open Chat"
          : r.student_interested
            ? "Interest sent (undo)"
            : r.company_interested
              ? "Match & unlock chat"
              : "Show interest";

        return el(
          "article",
          { class: "card" + (r.is_match ? " is-match" : "") },
          el(
            "div",
            { class: "card-top" },
            el(
              "div",
              {},
              el("h3", { class: "card-title" }, r.title),
              el("p", { class: "card-sub" }, el("strong", {}, r.company_name), " · ", r.location || r.work_mode),
            ),
            el("div", { class: scoreClass(r.match.score) }, el("strong", {}, `${r.match.score}%`), el("span", {}, "match")),
          ),
          el(
            "div",
            { class: "meta" },
            el("span", { class: "pill" }, r.area),
            el("span", { class: "pill" }, r.term),
            el("span", { class: "pill" }, r.work_mode),
            r.hourly_pay ? el("span", { class: "pill pill-accent" }, `$${r.hourly_pay}/hr`) : null,
            r.is_match
              ? el("span", { class: "pill pill-green" }, "Mutual Match")
              : r.company_interested
                ? el("span", { class: "pill pill-green" }, "Interested in you")
                : null,
          ),
          r.summary ? el("p", { class: "desc" }, r.summary) : null,
          el(
            "div",
            { class: "skills" },
            ...r.match.matchedSkills.map((s) => el("span", { class: "skill is-hit" }, `✓ ${s}`)),
            ...r.match.otherSkills.map((s) => el("span", { class: "skill" }, s)),
          ),
          r.website_url
            ? el("div", { class: "links-row" }, el("a", { href: r.website_url, target: "_blank", rel: "noopener noreferrer" }, "Company site ↗"))
            : null,
          el(
            "div",
            { class: "card-actions" },
            el(
              "button",
              {
                type: "button",
                class: r.is_match ? "btn btn-green btn-sm" : r.student_interested ? "btn btn-soft btn-sm" : "btn btn-primary btn-sm",
                onclick: async () => {
                  if (r.is_match) {
                    state.selectedMatch = { student_user_id: state.user.id, role_id: r.id };
                    await switchTab("matches");
                    return;
                  }
                  const res = await api("/api/interests", {
                    method: "POST",
                    body: { roleId: r.id, interested: !r.student_interested },
                  });
                  await loadTabData();
                  render();
                  toast(
                    res.is_match
                      ? `Mutual match with ${r.company_name}! Chat unlocked.`
                      : res.student_interested
                        ? `Interest sent to ${r.company_name}.`
                        : `Withdrew interest from ${r.company_name}.`,
                  );
                },
              },
              actionLabel,
            ),
          ),
        );
      }),
    );
  }

  // Company view: students
  if (!state.activeCompanyRoleId) {
    return el(
      "div",
      { id: "results-grid", class: "empty-state" },
      "Post a co-op role in the My Roles tab first so we can rank students against it.",
    );
  }

  const filtered = state.students.filter((s) => {
    if (f.area !== "All areas" && s.area !== f.area) return false;
    if (f.term !== "Any term" && s.term !== f.term) return false;
    if (f.onlyInterested && !s.student_interested) return false;
    if (q) {
      const hay = `${s.name} ${s.school} ${s.area} ${s.skills} ${s.location} ${s.bio}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    return el("div", { id: "results-grid", class: "empty-state" }, "No students match those filters.");
  }

  return el(
    "div",
    { id: "results-grid", class: "grid" },
    ...filtered.map((s) => {
      const actionLabel = s.is_match
        ? "Open Chat"
        : s.company_interested
          ? "Invited (undo)"
          : s.student_interested
            ? "Match & unlock chat"
            : "Invite to role";

      return el(
        "article",
        { class: "card" + (s.is_match ? " is-match" : "") },
        el(
          "div",
          { class: "card-top" },
          el(
            "div",
            {},
            el("h3", { class: "card-title" }, s.name),
            el("p", { class: "card-sub" }, el("strong", {}, s.school || "College Student"), " · ", s.location || s.work_mode),
          ),
          el("div", { class: scoreClass(s.match.score) }, el("strong", {}, `${s.match.score}%`), el("span", {}, "match")),
        ),
        el(
          "div",
          { class: "meta" },
          el("span", { class: "pill" }, s.area),
          el("span", { class: "pill" }, s.term),
          el("span", { class: "pill" }, s.work_mode),
          s.gpa != null ? el("span", { class: "pill pill-accent" }, `GPA ${Number(s.gpa).toFixed(1)}`) : null,
          s.is_match
            ? el("span", { class: "pill pill-green" }, "Mutual Match")
            : s.student_interested
              ? el("span", { class: "pill pill-green" }, "Applied / Interested")
              : null,
        ),
        s.bio ? el("p", { class: "desc" }, s.bio) : null,
        el(
          "div",
          { class: "skills" },
          ...s.match.matchedSkills.map((sk) => el("span", { class: "skill is-hit" }, `✓ ${sk}`)),
          ...s.match.otherSkills.map((sk) => el("span", { class: "skill" }, sk)),
        ),
        s.resume_url || s.portfolio_url
          ? el(
              "div",
              { class: "links-row" },
              s.resume_url ? el("a", { href: s.resume_url, target: "_blank", rel: "noopener noreferrer" }, "Resume ↗") : null,
              s.portfolio_url ? el("a", { href: s.portfolio_url, target: "_blank", rel: "noopener noreferrer" }, "Portfolio / GitHub ↗") : null,
            )
          : null,
        el(
          "div",
          { class: "card-actions" },
          el(
            "button",
            {
              type: "button",
              class: s.is_match ? "btn btn-green btn-sm" : s.company_interested ? "btn btn-soft btn-sm" : "btn btn-primary btn-sm",
              onclick: async () => {
                if (s.is_match) {
                  state.selectedMatch = { student_user_id: s.id, role_id: state.activeCompanyRoleId };
                  await switchTab("matches");
                  return;
                }
                const res = await api("/api/interests", {
                  method: "POST",
                  body: {
                    roleId: state.activeCompanyRoleId,
                    studentUserId: s.id,
                    interested: !s.company_interested,
                  },
                });
                await loadTabData();
                render();
                toast(
                  res.is_match
                    ? `Mutual match with ${s.name}! Chat unlocked.`
                    : res.company_interested
                      ? `Invite sent to ${s.name}.`
                      : `Removed invite for ${s.name}.`,
                );
              },
            },
            actionLabel,
          ),
        ),
      );
    }),
  );
}

// --- Views ---

function renderDiscoverView() {
  const isStudent = state.user.role === "student";
  return el(
    "main",
    { class: "page" },
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", { class: "page-title" }, isStudent ? "Discover Co-op Roles" : "Discover Co-op Students"),
        el(
          "p",
          { class: "page-sub" },
          isStudent
            ? `Ranked live for ${state.profile?.area || "your field"} · ${state.profile?.term || ""} · ${state.profile?.work_mode || ""}. Update your skills in My Profile & Links to refine matches.`
            : "Select one of your open roles to rank the best-fitting students by field, term, work mode, and skill overlap.",
        ),
      ),
      !isStudent && state.myRoles.length > 0
        ? el(
            "div",
            { class: "field", style: "min-width: 240px;" },
            el("label", {}, "Matching against role"),
            el(
              "select",
              {
                class: "select",
                onchange: async (e) => {
                  state.activeCompanyRoleId = Number(e.target.value);
                  await loadTabData();
                  render();
                },
              },
              ...state.myRoles.map((r) => {
                const opt = el("option", { value: r.id }, `${r.title} (${r.area})`);
                if (r.id === state.activeCompanyRoleId) opt.selected = true;
                return opt;
              }),
            ),
          )
        : isStudent
          ? el("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => switchTab("profile") }, "Edit my profile & skills")
          : el("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => switchTab("roles") }, "+ Post your first role"),
    ),
    renderFilterBar(isStudent),
    renderDiscoveryGrid(isStudent),
  );
}

function renderStudentProfileView() {
  const p = state.profile || {};
  const comp = computeCompleteness(p);
  return el(
    "main",
    { class: "page" },
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", { class: "page-title" }, "My Student Profile & Links"),
        el("p", { class: "page-sub" }, "Saved to the shared database so recruiting companies can discover you and review your resume or portfolio."),
      ),
    ),
    el(
      "div",
      { class: "progress-card" },
      el(
        "div",
        { class: "progress-head" },
        el("strong", {}, `Profile completeness: ${comp.percent}%`),
        comp.percent === 100
          ? el("span", { class: "pill pill-green" }, "Ready to stand out!")
          : el("span", { class: "pill pill-amber" }, `${comp.missing.length} left to add`),
      ),
      el("div", { class: "progress-track" }, el("div", { class: "progress-fill", style: `width:${comp.percent}%` })),
      comp.missing.length > 0
        ? el("div", { class: "progress-missing" }, "Missing: ", ...comp.missing.map((m) => el("span", { class: "pill" }, m)))
        : null,
    ),
    el(
      "form",
      {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          if (!payload.resume_url && state.profile?.resume_url?.startsWith("/api/resumes/")) {
            payload.resume_url = state.profile.resume_url;
          }
          try {
            const data = await api("/api/profile", { method: "PUT", body: payload });
            state.user = data.user;
            state.profile = data.profile;
            await refreshMeta();
            render();
            toast("Profile & links saved!");
          } catch (err) {
            toast(err.message);
          }
        },
      },
      el(
        "div",
        { class: "form-grid" },
        el("div", { class: "field" }, el("label", {}, "Full name"), el("input", { class: "input", name: "name", required: true, value: p.name || state.user.name })),
        el("div", { class: "field" }, el("label", {}, "College / University"), el("input", { class: "input", name: "school", value: p.school || "", placeholder: "e.g. University of Waterloo" })),
        el(
          "div",
          { class: "field" },
          el("label", {}, "Specialty area (or type custom)"),
          ...renderAreaCombo("area", p.area || state.meta.areas[0]),
        ),
        el(
          "div",
          { class: "field" },
          el("label", {}, "Current term / year"),
          el(
            "select",
            { class: "select", name: "term" },
            ...state.meta.terms.map((t) => {
              const o = el("option", { value: t }, t);
              if (t === p.term) o.selected = true;
              return o;
            }),
          ),
        ),
        el(
          "div",
          { class: "field" },
          el("label", {}, "Preferred work mode"),
          el(
            "select",
            { class: "select", name: "work_mode" },
            ...state.meta.modes.map((m) => {
              const o = el("option", { value: m }, m);
              if (m === p.work_mode) o.selected = true;
              return o;
            }),
          ),
        ),
        el("div", { class: "field" }, el("label", {}, "Location"), el("input", { class: "input", name: "location", value: p.location || "", placeholder: "e.g. Toronto, ON" })),
        el("div", { class: "field" }, el("label", {}, "GPA (out of 4.0)"), el("input", { class: "input", name: "gpa", type: "number", step: "0.01", min: "0", max: "4", value: p.gpa ?? "" })),
        el("div", { class: "field" }, el("label", {}, "Skills (comma-separated)"), el("input", { class: "input", name: "skills", value: p.skills || "", placeholder: "Python, SQL, React, Docker, Git" })),
        el(
          "div",
          { class: "field span-2" },
          el("label", {}, "Upload Resume from your files (PDF, DOC, DOCX · max 5 MB)"),
          el(
            "div",
            { class: "resume-upload-box" },
            el(
              "div",
              { class: "resume-upload-row" },
              el("input", {
                class: "input",
                type: "file",
                accept: ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                style: "background: var(--surface); cursor: pointer;",
                onchange: async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024) {
                    toast("Resume must be smaller than 5 MB.");
                    e.target.value = "";
                    return;
                  }
                  try {
                    const dataUrl = await new Promise((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(reader.result);
                      reader.onerror = () => reject(new Error("Could not read file."));
                      reader.readAsDataURL(file);
                    });
                    const res = await api("/api/profile/resume", {
                      method: "POST",
                      body: { filename: file.name, data: dataUrl },
                    });
                    state.profile = res.profile;
                    render();
                    toast(`Uploaded ${file.name}!`);
                  } catch (err) {
                    toast(err.message);
                  }
                },
              }),
            ),
            p.resume_url
              ? el(
                  "div",
                  { class: "resume-current" },
                  el(
                    "span",
                    {},
                    "Current resume: ",
                    el(
                      "a",
                      { href: p.resume_url, target: "_blank", rel: "noopener noreferrer", style: "font-weight:700;" },
                      p.resume_filename || p.resume_url,
                    ),
                  ),
                  el(
                    "button",
                    {
                      type: "button",
                      class: "btn btn-danger btn-sm",
                      onclick: async () => {
                        try {
                          const res = await api("/api/profile/resume", { method: "DELETE" });
                          state.profile = res.profile;
                          render();
                          toast("Resume removed.");
                        } catch (err) {
                          toast(err.message);
                        }
                      },
                    },
                    "Remove",
                  ),
                )
              : el("span", { style: "font-size:0.8rem; color:var(--muted);" }, "No file uploaded yet. Choose a PDF, DOC, or DOCX from your computer."),
          ),
        ),
        el("div", { class: "field" }, el("label", {}, "Or paste a Resume URL (optional)"), el("input", { class: "input", name: "resume_url", type: "url", value: p.resume_url && p.resume_url.startsWith("http") ? p.resume_url : "", placeholder: "https://drive.google.com/..." })),
        el("div", { class: "field" }, el("label", {}, "Portfolio / GitHub URL (optional)"), el("input", { class: "input", name: "portfolio_url", type: "url", value: p.portfolio_url || "", placeholder: "https://github.com/..." })),
        el("div", { class: "field span-2" }, el("label", {}, "Highlights & projects"), el("textarea", { class: "textarea", name: "bio", placeholder: "Share a capstone project, hackathon, or the kind of co-op role you're looking for." }, p.bio || "")),
      ),
      el("div", { style: "display:flex; justify-content:flex-end; gap:0.5rem;" }, el("button", { class: "btn btn-primary", type: "submit" }, "Save Profile")),
    ),
  );
}

function renderCompanyRolesView() {
  const ed = state.editingRole || {};
  const isEdit = Boolean(ed.id);

  return el(
    "main",
    { class: "page" },
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", { class: "page-title" }, "My Co-op Roles"),
        el("p", { class: "page-sub" }, "Post openings with exact specialty, target term, and required skills so the right students find you first."),
      ),
    ),
    el(
      "form",
      {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          try {
            if (isEdit) {
              await api(`/api/roles/${ed.id}`, { method: "PUT", body: payload });
              toast("Role updated!");
            } else {
              await api("/api/roles", { method: "POST", body: payload });
              toast("Co-op role published!");
            }
            state.editingRole = null;
            await refreshMeta();
            await loadTabData();
            render();
          } catch (err) {
            toast(err.message);
          }
        },
      },
      el("h2", { class: "panel-title" }, isEdit ? `Edit: ${ed.title}` : "Post a New Co-op Role"),
      el(
        "div",
        { class: "form-grid" },
        el("div", { class: "field" }, el("label", {}, "Role title"), el("input", { class: "input", name: "title", required: true, value: ed.title || "", placeholder: "e.g. Data Science Co-op" })),
        el(
          "div",
          { class: "field" },
          el("label", {}, "Specialty area (or type custom)"),
          ...renderAreaCombo("area", ed.area || state.meta.areas[0]),
        ),
        el(
          "div",
          { class: "field" },
          el("label", {}, "Target term / year"),
          el(
            "select",
            { class: "select", name: "term" },
            ...state.meta.terms.map((t) => {
              const o = el("option", { value: t }, t);
              if (t === ed.term) o.selected = true;
              return o;
            }),
          ),
        ),
        el(
          "div",
          { class: "field" },
          el("label", {}, "Work mode"),
          el(
            "select",
            { class: "select", name: "work_mode" },
            ...state.meta.modes.map((m) => {
              const o = el("option", { value: m }, m);
              if (m === ed.work_mode) o.selected = true;
              return o;
            }),
          ),
        ),
        el("div", { class: "field" }, el("label", {}, "Location"), el("input", { class: "input", name: "location", value: ed.location || "", placeholder: "Toronto, ON or Remote" })),
        el("div", { class: "field" }, el("label", {}, "Hourly pay ($/hr)"), el("input", { class: "input", name: "hourly_pay", type: "number", min: "0", step: "1", value: ed.hourly_pay ?? "" })),
        el("div", { class: "field" }, el("label", {}, "Required skills (comma-separated)"), el("input", { class: "input", name: "skills", value: ed.skills || "", placeholder: "Python, SQL, Docker, Git" })),
        el("div", { class: "field" }, el("label", {}, "Company / role website URL"), el("input", { class: "input", name: "website_url", type: "url", value: ed.website_url || "", placeholder: "https://..." })),
        el("div", { class: "field span-2" }, el("label", {}, "Role summary"), el("textarea", { class: "textarea", name: "summary", placeholder: "Describe what the student will build and the mentorship they'll receive." }, ed.summary || "")),
      ),
      el(
        "div",
        { style: "display:flex; justify-content:flex-end; gap:0.5rem;" },
        isEdit ? el("button", { class: "btn btn-ghost", type: "button", onclick: () => { state.editingRole = null; render(); } }, "Cancel") : null,
        el("button", { class: "btn btn-primary", type: "submit" }, isEdit ? "Save Changes" : "Publish Role"),
      ),
    ),
    state.myRoles.length === 0
      ? el("div", { class: "empty-state" }, "No roles posted yet. Use the form above to publish your first co-op opening.")
      : el(
          "div",
          { class: "grid" },
          ...state.myRoles.map((r) =>
            el(
              "article",
              { class: "card" },
              el("h3", { class: "card-title" }, r.title),
              el(
                "div",
                { class: "meta" },
                el("span", { class: "pill" }, r.area),
                el("span", { class: "pill" }, r.term),
                el("span", { class: "pill" }, r.work_mode),
                r.hourly_pay ? el("span", { class: "pill pill-accent" }, `$${r.hourly_pay}/hr`) : null,
              ),
              el(
                "div",
                { class: "meta" },
                el("span", { class: "pill pill-amber" }, `${r.interested_count} interested`),
                el("span", { class: "pill pill-green" }, `${r.match_count} matched`),
              ),
              el(
                "div",
                { class: "card-actions" },
                el(
                  "button",
                  {
                    type: "button",
                    class: "btn btn-primary btn-sm",
                    onclick: async () => {
                      state.activeCompanyRoleId = r.id;
                      await switchTab("discover");
                    },
                  },
                  "Find students",
                ),
                el("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => { state.editingRole = r; render(); window.scrollTo({ top: 0, behavior: "smooth" }); } }, "Edit"),
                el(
                  "button",
                  {
                    type: "button",
                    class: "btn btn-danger btn-sm",
                    onclick: async () => {
                      await api(`/api/roles/${r.id}`, { method: "DELETE" });
                      await loadTabData();
                      render();
                      toast("Role deleted.");
                    },
                  },
                  "Delete",
                ),
              ),
            ),
          ),
        ),
  );
}

function renderMatchesView() {
  const isStudent = state.user.role === "student";
  const matched = state.matches.filter((m) => m.is_match);
  const pending = state.matches.filter((m) => !m.is_match);
  const activeItem = state.selectedMatch
    ? matched.find(
        (m) =>
          m.student_user_id === state.selectedMatch.student_user_id &&
          m.role_id === state.selectedMatch.role_id,
      )
    : null;

  return el(
    "main",
    { class: "page" },
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", { class: "page-title" }, "Matches & Chat"),
        el("p", { class: "page-sub" }, "Messaging is unlocked for mutual matches and saved in the shared SQLite database. Open another browser window with the other account to chat live."),
      ),
    ),
    el(
      "div",
      { class: "chat-layout" },
      el(
        "aside",
        { class: "thread-list" },
        el("div", { class: "demo-label", style: "margin-bottom:0.2rem;" }, `Mutual matches (${matched.length})`),
        matched.length === 0
          ? el("div", { class: "empty-state", style: "padding:1.25rem;" }, "No mutual matches yet.")
          : matched.map((m) => {
              const selected =
                activeItem &&
                activeItem.student_user_id === m.student_user_id &&
                activeItem.role_id === m.role_id;
              return el(
                "button",
                {
                  type: "button",
                  class: "thread-item" + (selected ? " is-selected" : ""),
                  onclick: async () => {
                    state.selectedMatch = { student_user_id: m.student_user_id, role_id: m.role_id };
                    await loadMessages(m.student_user_id, m.role_id, true);
                    startChatPollIfNeeded();
                  },
                },
                el(
                  "div",
                  { class: "thread-head" },
                  el("strong", {}, isStudent ? m.company_name : m.student_name),
                  el("span", { class: "pill pill-green" }, "Matched"),
                ),
                el("div", { class: "thread-sub" }, m.role_title),
                m.last_message ? el("div", { class: "thread-sub", style: "white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" }, m.last_message) : null,
              );
            }),
        el("div", { class: "demo-label", style: "margin-top:0.85rem; margin-bottom:0.2rem;" }, `Pending (${pending.length})`),
        ...pending.map((m) => {
          const theyWant = isStudent ? m.company_interested : m.student_interested;
          return el(
            "div",
            { class: "thread-item" },
            el(
              "div",
              { class: "thread-head" },
              el("strong", {}, isStudent ? m.company_name : m.student_name),
              el("span", { class: theyWant ? "pill pill-green" : "pill pill-amber" }, theyWant ? "Interested in you" : "Waiting"),
            ),
            el("div", { class: "thread-sub" }, m.role_title),
            theyWant
              ? el(
                  "button",
                  {
                    type: "button",
                    class: "btn btn-primary btn-sm",
                    style: "margin-top:0.4rem;",
                    onclick: async () => {
                      await api("/api/interests", {
                        method: "POST",
                        body: isStudent
                          ? { roleId: m.role_id, interested: true }
                          : { roleId: m.role_id, studentUserId: m.student_user_id, interested: true },
                      });
                      state.selectedMatch = { student_user_id: m.student_user_id, role_id: m.role_id };
                      await loadTabData();
                      render();
                      startChatPollIfNeeded();
                      toast("Mutual match unlocked!");
                    },
                  },
                  "Accept match & chat",
                )
              : null,
          );
        }),
      ),
      activeItem
        ? el(
            "section",
            { class: "chat-box" },
            el(
              "div",
              { class: "chat-header" },
              el(
                "div",
                {},
                el("strong", {}, isStudent ? activeItem.company_name : activeItem.student_name),
                el("div", { class: "card-sub" }, `${activeItem.role_title} · ${activeItem.area} · ${activeItem.term}`),
              ),
              el(
                "div",
                { class: "links-row", style: "align-items:center;" },
                !isStudent && activeItem.resume_url ? el("a", { href: activeItem.resume_url, target: "_blank", rel: "noopener noreferrer" }, "Resume ↗") : null,
                !isStudent && activeItem.portfolio_url ? el("a", { href: activeItem.portfolio_url, target: "_blank", rel: "noopener noreferrer" }, "Portfolio ↗") : null,
                isStudent && activeItem.website_url ? el("a", { href: activeItem.website_url, target: "_blank", rel: "noopener noreferrer" }, "Company site ↗") : null,
                el(
                  "button",
                  {
                    type: "button",
                    class: "btn btn-soft btn-sm",
                    onclick: () => {
                      state.showInterviewForm = !state.showInterviewForm;
                      render();
                    },
                  },
                  state.showInterviewForm ? "Close scheduler" : "📅 Schedule interview",
                ),
              ),
            ),
            state.showInterviewForm || state.interviews.length > 0
              ? el(
                  "div",
                  { class: "iv-bar" },
                  state.showInterviewForm
                    ? el(
                        "form",
                        {
                          class: "iv-form",
                          onsubmit: async (e) => {
                            e.preventDefault();
                            const fd = new FormData(e.target);
                            try {
                              await api(`/api/interviews/${activeItem.student_user_id}/${activeItem.role_id}`, {
                                method: "POST",
                                body: Object.fromEntries(fd.entries()),
                              });
                              state.showInterviewForm = false;
                              await loadMessages(activeItem.student_user_id, activeItem.role_id, true);
                              toast("Interview time proposed!");
                            } catch (err) {
                              toast(err.message);
                            }
                          },
                        },
                        el("div", { class: "field" }, el("label", {}, "Date & time"), el("input", { class: "input", type: "datetime-local", name: "scheduled_for", required: true })),
                        el(
                          "div",
                          { class: "field" },
                          el("label", {}, "Duration"),
                          el(
                            "select",
                            { class: "select", name: "duration_min" },
                            el("option", { value: "20" }, "20 min"),
                            el("option", { value: "30", selected: true }, "30 min"),
                            el("option", { value: "45" }, "45 min"),
                            el("option", { value: "60" }, "60 min"),
                          ),
                        ),
                        el("div", { class: "field" }, el("label", {}, "Meeting link (optional)"), el("input", { class: "input", type: "url", name: "meeting_link", placeholder: "https://meet.google.com/..." })),
                        el("button", { class: "btn btn-primary btn-sm", type: "submit" }, "Send invite"),
                      )
                    : null,
                  ...state.interviews.slice(0, 2).map((iv) =>
                    el(
                      "div",
                      { class: `iv-card is-${iv.status}` },
                      el(
                        "div",
                        {},
                        el("strong", {}, `Interview: ${iv.scheduled_for.replace("T", " ")} (${iv.duration_min} min)`),
                        iv.meeting_link
                          ? el("div", {}, el("a", { href: iv.meeting_link, target: "_blank", rel: "noopener noreferrer" }, "Join meeting link ↗"))
                          : null,
                      ),
                      el(
                        "div",
                        { style: "display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;" },
                        el(
                          "span",
                          { class: iv.status === "confirmed" ? "pill pill-green" : iv.status === "cancelled" ? "pill" : "pill pill-amber" },
                          iv.status,
                        ),
                        iv.status === "proposed" && iv.proposed_by_user_id !== state.user.id
                          ? el(
                              "button",
                              {
                                type: "button",
                                class: "btn btn-green btn-sm",
                                onclick: async () => {
                                  await api(`/api/interviews/${iv.id}`, { method: "PUT", body: { status: "confirmed" } });
                                  await loadMessages(activeItem.student_user_id, activeItem.role_id, true);
                                  toast("Interview confirmed!");
                                },
                              },
                              "Confirm",
                            )
                          : null,
                        iv.status !== "cancelled"
                          ? el(
                              "button",
                              {
                                type: "button",
                                class: "btn btn-ghost btn-sm",
                                onclick: async () => {
                                  await api(`/api/interviews/${iv.id}`, { method: "PUT", body: { status: "cancelled" } });
                                  await loadMessages(activeItem.student_user_id, activeItem.role_id, true);
                                  toast("Interview cancelled.");
                                },
                              },
                              "Cancel",
                            )
                          : null,
                      ),
                    ),
                  ),
                )
              : null,
            el(
              "div",
              { id: "chat-scroll", class: "chat-messages" },
              state.messages.length === 0
                ? el("div", { class: "empty-state", style: "margin:auto 0;" }, "You matched! Send a quick message to introduce yourself.")
                : state.messages.map((msg) =>
                    el(
                      "div",
                      { class: "bubble" + (msg.sender_user_id === state.user.id ? " is-mine" : "") },
                      el("div", { class: "bubble-meta" }, `${msg.sender_name} · ${formatTime(msg.created_at)}`),
                      msg.body,
                    ),
                  ),
            ),
            el(
              "form",
              {
                class: "chat-form",
                onsubmit: async (e) => {
                  e.preventDefault();
                  const input = e.target.elements.message;
                  const body = input.value.trim();
                  if (!body) return;
                  try {
                    await api(`/api/messages/${activeItem.student_user_id}/${activeItem.role_id}`, {
                      method: "POST",
                      body: { body },
                    });
                    input.value = "";
                    await loadMessages(activeItem.student_user_id, activeItem.role_id, true);
                  } catch (err) {
                    toast(err.message);
                  }
                },
              },
              el("input", { class: "input", name: "message", placeholder: "Write a message…", autocomplete: "off", required: true }),
              el("button", { class: "btn btn-primary", type: "submit" }, "Send"),
            ),
          )
        : el("div", { class: "empty-state" }, "Select a mutual match on the left to start chatting."),
    ),
  );
}

function renderOverviewView() {
  const o = state.overview;
  if (!o) return el("main", { class: "page" }, el("div", { class: "boot-loader" }, "Loading market overview…"));
  const maxVal = Math.max(1, ...o.byArea.flatMap((a) => [a.roles, a.students]));

  return el(
    "main",
    { class: "page" },
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", { class: "page-title" }, "Co-op Market Overview"),
        el("p", { class: "page-sub" }, "Live counts from the shared database showing where open co-op roles and student supply line up—or where a field is saturated."),
      ),
    ),
    el(
      "div",
      { class: "stats-row" },
      el("div", { class: "stat-card" }, el("div", { class: "stat-label" }, "Open Co-op Roles"), el("div", { class: "stat-value" }, o.totals.totalRoles)),
      el("div", { class: "stat-card" }, el("div", { class: "stat-label" }, "Students Registered"), el("div", { class: "stat-value" }, o.totals.totalStudents)),
      el("div", { class: "stat-card" }, el("div", { class: "stat-label" }, "Mutual Matches"), el("div", { class: "stat-value" }, o.totals.totalMatches)),
      el("div", { class: "stat-card" }, el("div", { class: "stat-label" }, "Chat Messages"), el("div", { class: "stat-value" }, o.totals.totalMessages)),
    ),
    el(
      "section",
      { class: "panel" },
      el("h2", { class: "panel-title" }, "Roles (blue) vs. Students (green) by specialty"),
      el(
        "div",
        { class: "bar-chart" },
        ...o.byArea.map((row) =>
          el(
            "div",
            { class: "bar-row" },
            el("strong", {}, row.area),
            el(
              "div",
              { class: "bar-tracks" },
              el("div", { class: "bar-track" }, el("div", { class: "bar-fill-roles", style: `width:${(row.roles / maxVal) * 100}%` })),
              el("div", { class: "bar-track" }, el("div", { class: "bar-fill-students", style: `width:${(row.students / maxVal) * 100}%` })),
            ),
            el("span", { style: "color:var(--muted); font-size:0.8rem;" }, `${row.roles} roles · ${row.students} students`),
          ),
        ),
      ),
    ),
  );
}

// --- Render ---

function renderWebJobsGrid() {
  const f = state.externalFilters;
  const q = f.search.trim().toLowerCase();
  const filtered = state.externalJobs.filter((j) => {
    if (f.onlyCanada && !j.is_canada) return false;
    if (f.area !== "All areas" && j.area !== f.area) return false;
    if (f.onlyEarlyCareer && !j.is_early_career) return false;
    if (q) {
      const hay = `${j.title} ${j.company_name} ${j.area} ${j.skills} ${j.location} ${j.summary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.externalLoading && state.externalJobs.length === 0) {
    return el("div", { id: "webjobs-grid", class: "empty-state" }, "Fetching live jobs from Remotive & Arbeitnow…");
  }
  if (filtered.length === 0) {
    return el(
      "div",
      { id: "webjobs-grid", class: "empty-state" },
      "No live web jobs matched those filters. Try clearing your search or turning off the Intern/Entry-level toggle.",
    );
  }

  return el(
    "div",
    { id: "webjobs-grid", class: "grid" },
    ...filtered.slice(0, 60).map((j) =>
      el(
        "article",
        { class: "card" },
        el(
          "div",
          { class: "card-top" },
          el(
            "div",
            {},
            el("h3", { class: "card-title" }, j.title),
            el("p", { class: "card-sub" }, el("strong", {}, j.company_name), " · ", j.location || j.work_mode),
          ),
          el("div", { class: scoreClass(j.match?.score || 50) }, el("strong", {}, `${j.match?.score || 50}%`), el("span", {}, "match")),
        ),
        el(
          "div",
          { class: "meta" },
          el("span", { class: "pill" }, j.area),
          el("span", { class: "pill" }, j.work_mode),
          j.is_canada ? el("span", { class: "pill pill-green" }, "Canada eligible") : null,
          el("span", { class: "pill pill-accent" }, j.source),
          j.is_early_career ? el("span", { class: "pill pill-amber" }, "Intern / Entry-level") : null,
        ),
        j.summary ? el("p", { class: "desc" }, j.summary) : null,
        j.skills
          ? el(
              "div",
              { class: "skills" },
              ...(j.match?.matchedSkills || []).map((s) => el("span", { class: "skill is-hit" }, `✓ ${s}`)),
              ...(j.match?.otherSkills || []).map((s) => el("span", { class: "skill" }, s)),
            )
          : null,
        el(
          "div",
          { class: "card-actions" },
          el(
            "a",
            {
              class: "btn btn-primary btn-sm",
              href: j.apply_url,
              target: "_blank",
              rel: "noopener noreferrer",
              style: "text-decoration:none;",
            },
            "Apply externally ↗",
          ),
        ),
      ),
    ),
  );
}

function renderWebJobsView() {
  const f = state.externalFilters;
  const sourceLabel = state.externalSources.length
    ? state.externalSources.map((s) => `${s.name} (${s.count})`).join(" · ")
    : "Jobicy Canada & Remotive";

  return el(
    "main",
    { class: "page" },
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", { class: "page-title" }, "Live Web Jobs"),
        el(
          "p",
          { class: "page-sub" },
          `Fetched automatically from public job boards (${sourceLabel}) and ranked against your Co-opBridge profile—even if the company hasn’t signed up yet.`,
        ),
      ),
      el(
        "button",
        {
          type: "button",
          class: "btn btn-ghost btn-sm",
          disabled: state.externalLoading,
          onclick: async () => {
            await loadExternalJobs(true);
            render();
            toast(`Refreshed ${state.externalJobs.length} live jobs!`);
          },
        },
        state.externalLoading ? "Refreshing…" : "↻ Refresh feed",
      ),
    ),
    el(
      "div",
      { class: "toolbar" },
      el("input", {
        class: "input",
        type: "search",
        value: f.search,
        placeholder: "Search web jobs (e.g. intern, python, marketing, remote)...",
        oninput: (e) => {
          f.search = e.target.value;
          const g = document.getElementById("webjobs-grid");
          if (g) g.replaceWith(renderWebJobsGrid());
        },
      }),
      el(
        "select",
        {
          class: "select",
          onchange: (e) => {
            f.area = e.target.value;
            const g = document.getElementById("webjobs-grid");
            if (g) g.replaceWith(renderWebJobsGrid());
          },
        },
        ...["All areas", ...state.meta.areas].map((a) => {
          const opt = el("option", { value: a }, a);
          if (a === f.area) opt.selected = true;
          return opt;
        }),
      ),
      el(
        "label",
        { class: "check-pill" },
        el("input", {
          type: "checkbox",
          checked: f.onlyCanada,
          onchange: (e) => {
            f.onlyCanada = e.target.checked;
            const g = document.getElementById("webjobs-grid");
            if (g) g.replaceWith(renderWebJobsGrid());
          },
        }),
        "Canada only",
      ),
      el(
        "label",
        { class: "check-pill" },
        el("input", {
          type: "checkbox",
          checked: f.onlyEarlyCareer,
          onchange: (e) => {
            f.onlyEarlyCareer = e.target.checked;
            const g = document.getElementById("webjobs-grid");
            if (g) g.replaceWith(renderWebJobsGrid());
          },
        }),
        "Intern / Co-op / Entry-level only",
      ),
    ),
    renderWebJobsGrid(),
  );
}

function render() {
  appRoot.replaceChildren();
  if (!state.user) {
    appRoot.append(renderAuth());
    return;
  }

  appRoot.append(renderTopbar());
  if (state.tab === "discover") appRoot.append(renderDiscoverView());
  else if (state.tab === "webjobs") appRoot.append(renderWebJobsView());
  else if (state.tab === "profile") appRoot.append(renderStudentProfileView());
  else if (state.tab === "roles") appRoot.append(renderCompanyRolesView());
  else if (state.tab === "matches") appRoot.append(renderMatchesView());
  else if (state.tab === "overview") appRoot.append(renderOverviewView());
}

// --- Boot ---

async function boot() {
  try {
    const [meta, me] = await Promise.all([api("/api/meta"), api("/api/auth/me")]);
    state.meta = meta;
    state.user = me.user;
    state.profile = me.profile;
    if (state.user) {
      await loadTabData();
    }
  } catch (err) {
    toast(err.message);
  }
  render();
  startChatPollIfNeeded();
}

// Subtle 3D tilt on match & role cards (disabled automatically under prefers-reduced-motion)
let activeTiltCard = null;
const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");

document.addEventListener("pointermove", (e) => {
  if (prefersReduced?.matches) return;
  const card = e.target.closest?.(".card");
  if (activeTiltCard && activeTiltCard !== card) {
    activeTiltCard.style.setProperty("--rx", "0deg");
    activeTiltCard.style.setProperty("--ry", "0deg");
  }
  activeTiltCard = card || null;
  if (!card) return;
  const r = card.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5;
  const y = (e.clientY - r.top) / r.height - 0.5;
  card.style.setProperty("--ry", `${(x * 5).toFixed(2)}deg`);
  card.style.setProperty("--rx", `${(-y * 4).toFixed(2)}deg`);
});

document.addEventListener("pointerleave", () => {
  if (!activeTiltCard) return;
  activeTiltCard.style.setProperty("--rx", "0deg");
  activeTiltCard.style.setProperty("--ry", "0deg");
  activeTiltCard = null;
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

boot();
