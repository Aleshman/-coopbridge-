// Custom interactive blocks for Co-opBridge:
// Two-sided matching boards for Students and Companies, plus a Mutual Match hub.
// All data and matching signals are simulated locally in the browser.

const PREFS_KEY = "coopbridge-prefs-1";

const AREAS = [
  "All areas",
  "Software Engineering",
  "Data & AI",
  "Mechanical & Robotics",
  "Electrical & Hardware",
  "Product & UX",
  "Finance & Analytics",
  "Biotech & Health",
];

const TERMS = ["Any term", "Year 2 · Sem 3", "Year 2 · Sem 4", "Year 3", "Year 4"];
const MODES = ["Any mode", "Hybrid", "Remote", "On-site"];

const defaultPrefs = {
  student: {
    area: "Software Engineering",
    term: "Year 2 · Sem 3",
    workMode: "Hybrid",
    skills: "Python, SQL, Docker, Git, React",
    filterArea: "All areas",
    search: "",
    onlyInterested: false,
  },
  company: {
    area: "Software Engineering",
    term: "Year 2 · Sem 3",
    workMode: "Hybrid",
    skills: "Python, SQL, Docker, REST APIs, Git",
    filterArea: "All areas",
    search: "",
    onlyInterested: false,
  },
  notes: {},
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return structuredClone(defaultPrefs);
    const parsed = JSON.parse(raw);
    return {
      student: { ...defaultPrefs.student, ...(parsed.student || {}) },
      company: { ...defaultPrefs.company, ...(parsed.company || {}) },
      notes: parsed.notes || {},
    };
  } catch {
    return structuredClone(defaultPrefs);
  }
}

let state = loadPrefs();

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted browsers.
  }
}

function parseSkills(text) {
  return String(text || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function computeMatch(item, target) {
  let score = 0;
  const reasons = [];

  if (target.area && target.area !== "All areas") {
    if (item.area === target.area) {
      score += 50;
      reasons.push("Exact field");
    } else {
      score += 8;
    }
  } else {
    score += 35;
  }

  if (target.term && target.term !== "Any term") {
    if (item.term === target.term) {
      score += 20;
      reasons.push("Same term");
    } else {
      score += 6;
    }
  } else {
    score += 15;
  }

  if (target.workMode && target.workMode !== "Any mode") {
    if (item.workMode === target.workMode) {
      score += 15;
      reasons.push(item.workMode);
    } else if (item.workMode === "Remote" || target.workMode === "Remote") {
      score += 9;
    } else {
      score += 3;
    }
  } else {
    score += 10;
  }

  const targetSkills = parseSkills(target.skills).map((s) => s.toLowerCase());
  const itemSkills = parseSkills(item.skills);
  const matchedSkills = [];
  const otherSkills = [];

  for (const s of itemSkills) {
    if (targetSkills.includes(s.toLowerCase())) {
      matchedSkills.push(s);
    } else {
      otherSkills.push(s);
    }
  }

  if (targetSkills.length > 0 && itemSkills.length > 0) {
    const ratio = matchedSkills.length / Math.max(1, Math.min(targetSkills.length, itemSkills.length));
    score += Math.round(ratio * 15);
  } else {
    score += 8;
  }

  return {
    score: Math.min(99, Math.max(12, score)),
    matchedSkills,
    otherSkills,
    reasons,
  };
}

function scoreTone(score) {
  if (score >= 82) return "high";
  if (score >= 58) return "mid";
  return "low";
}

function makeSelect(el, label, options, value, onchange) {
  const select = el(
    "select.cb-input",
    {
      value,
      onchange: (e) => onchange(e.target.value),
    },
    ...options.map((opt) => {
      const optionEl = el("option", { value: opt }, opt);
      if (opt === value) optionEl.selected = true;
      return optionEl;
    }),
  );
  return el("label.cb-field", {}, el("span.cb-label", {}, label), select);
}

function makeTextInput(el, label, value, placeholder, oninput) {
  const input = el("input.cb-input", {
    type: "text",
    value: value || "",
    placeholder: placeholder || "",
    oninput: (e) => oninput(e.target.value),
  });
  return el("label.cb-field.cb-field-wide", {}, el("span.cb-label", {}, label), input);
}

function buildRoleCard(role, match, api) {
  const { el, update, openForm, toast } = api;
  const isMatched = role.status === "Matched";
  const isShortlisted = role.status === "Shortlisted";
  const mutual = role.companyInterested;

  const actionLabel = isMatched
    ? "Mutual match"
    : isShortlisted
      ? mutual
        ? "Accept match"
        : "Shortlisted"
      : mutual
        ? "Connect (mutual)"
        : "Show interest";

  const actionClass = isMatched
    ? "cb-btn cb-btn-matched"
    : mutual
      ? "cb-btn cb-btn-primary"
      : isShortlisted
        ? "cb-btn cb-btn-soft"
        : "cb-btn cb-btn-primary";

  function handleAction() {
    if (isMatched) {
      update("role", role.id, { status: "Shortlisted" });
      toast(`Moved ${role.company} back to your shortlist.`);
      return;
    }
    if (mutual) {
      update("role", role.id, { status: "Matched" });
      toast(`Mutual match unlocked with ${role.company}!`);
    } else if (isShortlisted) {
      update("role", role.id, { status: "Open" });
      toast(`Removed ${role.company} from shortlist.`);
    } else {
      update("role", role.id, { status: "Shortlisted" });
      toast(`Interest sent to ${role.company} (saved locally).`);
    }
  }

  return el(
    "article.cb-card" + (isMatched ? ".is-matched" : ""),
    {},
    el(
      "div.cb-card-top",
      {},
      el(
        "div.cb-card-heading",
        {},
        el("h3.cb-card-title", {}, role.title || "Untitled Role"),
        el(
          "p.cb-card-sub",
          {},
          el("strong", {}, role.company || "Company"),
          " · ",
          role.location || role.workMode || "Location TBD",
        ),
      ),
      el(
        "div.cb-score.cb-score-" + scoreTone(match.score),
        { title: "Match score based on your field, term, work mode, and skills" },
        el("strong", {}, `${match.score}%`),
        el("span", {}, "match"),
      ),
    ),
    el(
      "div.cb-meta",
      {},
      el("span.cb-pill", {}, role.area || "General"),
      el("span.cb-pill", {}, role.term || "Any term"),
      el("span.cb-pill", {}, role.workMode || "Flexible"),
      role.hourlyPay ? el("span.cb-pill.cb-pill-pay", {}, `$${role.hourlyPay}/hr`) : null,
      mutual ? el("span.cb-pill.cb-pill-mutual", {}, "Company interested in you") : null,
    ),
    role.notes ? el("p.cb-desc", {}, role.notes) : null,
    el(
      "div.cb-skills",
      {},
      ...match.matchedSkills.map((s) => el("span.cb-skill.is-hit", {}, `✓ ${s}`)),
      ...match.otherSkills.map((s) => el("span.cb-skill", {}, s)),
    ),
    el(
      "div.cb-card-actions",
      {},
      el("button", { className: actionClass, type: "button", onclick: handleAction }, actionLabel),
      el(
        "button.cb-btn.cb-btn-ghost",
        { type: "button", onclick: () => openForm("role", role) },
        "Details / Edit",
      ),
    ),
  );
}

function buildStudentCard(student, match, api) {
  const { el, update, openForm, toast } = api;
  const isMatched = student.status === "Matched";
  const isInvited = student.status === "Invited";
  const mutual = student.studentInterested;

  const actionLabel = isMatched
    ? "Mutual match"
    : isInvited
      ? mutual
        ? "Confirm match"
        : "Invited"
      : mutual
        ? "Match & invite"
        : "Invite to apply";

  const actionClass = isMatched
    ? "cb-btn cb-btn-matched"
    : mutual
      ? "cb-btn cb-btn-primary"
      : isInvited
        ? "cb-btn cb-btn-soft"
        : "cb-btn cb-btn-primary";

  function handleAction() {
    if (isMatched) {
      update("student", student.id, { status: "Invited" });
      toast(`Moved ${student.name} back to Invited.`);
      return;
    }
    if (mutual) {
      update("student", student.id, { status: "Matched" });
      toast(`Mutual match unlocked with ${student.name}!`);
    } else if (isInvited) {
      update("student", student.id, { status: "Available" });
      toast(`Removed invite for ${student.name}.`);
    } else {
      update("student", student.id, { status: "Invited" });
      toast(`Interview invite sent to ${student.name} (saved locally).`);
    }
  }

  return el(
    "article.cb-card" + (isMatched ? ".is-matched" : ""),
    {},
    el(
      "div.cb-card-top",
      {},
      el(
        "div.cb-card-heading",
        {},
        el("h3.cb-card-title", {}, student.name || "Student"),
        el(
          "p.cb-card-sub",
          {},
          el("strong", {}, student.school || "College"),
          " · ",
          student.location || student.workMode || "Location TBD",
        ),
      ),
      el(
        "div.cb-score.cb-score-" + scoreTone(match.score),
        { title: "Match score based on your role target" },
        el("strong", {}, `${match.score}%`),
        el("span", {}, "match"),
      ),
    ),
    el(
      "div.cb-meta",
      {},
      el("span.cb-pill", {}, student.area || "General"),
      el("span.cb-pill", {}, student.term || "Any term"),
      el("span.cb-pill", {}, student.workMode || "Flexible"),
      student.gpa ? el("span.cb-pill.cb-pill-pay", {}, `GPA ${Number(student.gpa).toFixed(1)}`) : null,
      mutual ? el("span.cb-pill.cb-pill-mutual", {}, "Interested in your team") : null,
    ),
    student.notes ? el("p.cb-desc", {}, student.notes) : null,
    el(
      "div.cb-skills",
      {},
      ...match.matchedSkills.map((s) => el("span.cb-skill.is-hit", {}, `✓ ${s}`)),
      ...match.otherSkills.map((s) => el("span.cb-skill", {}, s)),
    ),
    el(
      "div.cb-card-actions",
      {},
      el("button", { className: actionClass, type: "button", onclick: handleAction }, actionLabel),
      el(
        "button.cb-btn.cb-btn-ghost",
        { type: "button", onclick: () => openForm("student", student) },
        "Details / Edit",
      ),
    ),
  );
}

function buildMatcherBlock(mode, options, api) {
  const { el, records, openForm, empty } = api;
  const isStudentView = mode === "student";
  const pref = state[mode];
  const recordType = isStudentView ? "role" : "student";
  const allItems = records(recordType);

  const root = el("section.cb-wrap");
  const resultsWrap = el("div.cb-grid");
  const countEl = el("span.cb-count");

  function renderResults() {
    resultsWrap.replaceChildren();
    const q = String(pref.search || "").trim().toLowerCase();

    const ranked = allItems
      .map((item) => ({ item, match: computeMatch(item, pref) }))
      .filter(({ item }) => {
        if (pref.filterArea && pref.filterArea !== "All areas" && item.area !== pref.filterArea) {
          return false;
        }
        if (pref.onlyInterested) {
          const isWarm = isStudentView ? item.companyInterested : item.studentInterested;
          if (!isWarm) return false;
        }
        if (q) {
          const haystack = isStudentView
            ? `${item.title} ${item.company} ${item.area} ${item.skills} ${item.location} ${item.notes}`
            : `${item.name} ${item.school} ${item.area} ${item.skills} ${item.location} ${item.notes}`;
          if (!haystack.toLowerCase().includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aWarm = (isStudentView ? a.item.companyInterested : a.item.studentInterested) ? 1 : 0;
        const bWarm = (isStudentView ? b.item.companyInterested : b.item.studentInterested) ? 1 : 0;
        if (b.match.score !== a.match.score) return b.match.score - a.match.score;
        return bWarm - aWarm;
      });

    countEl.textContent = `${ranked.length} ${ranked.length === 1 ? "result" : "results"} ranked by fit`;

    if (ranked.length === 0) {
      resultsWrap.append(
        el(
          "div.cb-empty",
          {},
          empty(
            isStudentView
              ? "No co-op roles match those filters yet. Try clearing the search or choosing All areas."
              : "No student profiles match those filters yet. Try clearing the search or choosing All areas.",
          ),
        ),
      );
      return;
    }

    for (const { item, match } of ranked) {
      resultsWrap.append(
        isStudentView ? buildRoleCard(item, match, api) : buildStudentCard(item, match, api),
      );
    }
  }

  function updatePref(key, value) {
    pref[key] = value;
    savePrefs();
    renderResults();
  }

  const profilePanel = el(
    "div.cb-panel",
    {},
    el(
      "div.cb-panel-head",
      {},
      el(
        "div",
        {},
        el("h2.cb-panel-title", {}, isStudentView ? "Your Student Match Profile" : "Your Hiring Target"),
        el(
          "p.cb-panel-sub",
          {},
          isStudentView
            ? "Adjust your field, semester, and skills to re-rank roles live."
            : "Set the specialty and skills your team needs to surface top co-op students first.",
        ),
      ),
      el(
        "button.cb-btn.cb-btn-primary",
        { type: "button", onclick: () => openForm(recordType) },
        isStudentView ? "+ Post Co-op Role" : "+ Add Student Profile",
      ),
    ),
    el(
      "div.cb-controls",
      {},
      makeSelect(el, "Specialty area", AREAS, pref.area, (v) => updatePref("area", v)),
      makeSelect(el, isStudentView ? "Your term / year" : "Target term / year", TERMS, pref.term, (v) =>
        updatePref("term", v),
      ),
      makeSelect(el, "Work mode", MODES, pref.workMode, (v) => updatePref("workMode", v)),
      makeTextInput(
        el,
        isStudentView ? "Your skills (comma-separated)" : "Required skills (comma-separated)",
        pref.skills,
        "Python, SQL, Docker, Git",
        (v) => updatePref("skills", v),
      ),
    ),
    el(
      "p.cb-sim-note",
      {},
      "Prototype note: match scores and mutual-interest badges are simulated locally in your browser.",
    ),
  );

  const filterBar = el(
    "div.cb-toolbar",
    {},
    el("input.cb-input.cb-search", {
      type: "search",
      value: pref.search || "",
      placeholder: isStudentView
        ? "Search roles, companies, skills, or city..."
        : "Search students, schools, skills, or city...",
      oninput: (e) => updatePref("search", e.target.value),
    }),
    el(
      "select.cb-input.cb-filter-select",
      {
        onchange: (e) => updatePref("filterArea", e.target.value),
      },
      ...AREAS.map((opt) => {
        const optionEl = el("option", { value: opt }, opt);
        if (opt === pref.filterArea) optionEl.selected = true;
        return optionEl;
      }),
    ),
    el(
      "label.cb-toggle",
      {},
      el("input", {
        type: "checkbox",
        checked: Boolean(pref.onlyInterested),
        onchange: (e) => updatePref("onlyInterested", e.target.checked),
      }),
      el("span", {}, isStudentView ? "Interested in you only" : "Interested students only"),
    ),
    countEl,
  );

  root.append(profilePanel, filterBar, resultsWrap);
  renderResults();
  return root;
}

export const blocks = {
  studentMatcher(options, api) {
    return buildMatcherBlock("student", options, api);
  },

  companyMatcher(options, api) {
    return buildMatcherBlock("company", options, api);
  },

  matchHub(options, api) {
    const { el, records, update, toast, empty } = api;
    const roles = records("role");
    const students = records("student");

    const matchedRoles = roles.filter((r) => r.status === "Matched");
    const shortlistedRoles = roles.filter((r) => r.status === "Shortlisted");
    const matchedStudents = students.filter((s) => s.status === "Matched");
    const invitedStudents = students.filter((s) => s.status === "Invited");

    function noteBox(key, label, placeholder) {
      const current = state.notes[key] || "";
      const input = el("textarea.cb-textarea", {
        rows: 2,
        value: current,
        placeholder,
        oninput: (e) => {
          state.notes[key] = e.target.value;
          savePrefs();
        },
      });
      return el(
        "div.cb-note-row",
        {},
        input,
        el(
          "button.cb-btn.cb-btn-soft",
          {
            type: "button",
            onclick: () => {
              if (!input.value.trim()) {
                toast("Write a quick intro note first.");
                return;
              }
              toast(`Intro note saved locally for ${label}.`);
            },
          },
          "Save intro note",
        ),
      );
    }

    function renderRoleGroup(title, list, badgeText, emptyText) {
      return el(
        "div.cb-hub-section",
        {},
        el(
          "div.cb-hub-head",
          {},
          el("h3.cb-hub-title", {}, title),
          el("span.cb-pill", {}, `${list.length}`),
        ),
        list.length === 0
          ? empty(emptyText)
          : el(
              "div.cb-hub-list",
              {},
              ...list.map((role) =>
                el(
                  "div.cb-hub-item",
                  {},
                  el(
                    "div.cb-hub-main",
                    {},
                    el(
                      "div.cb-hub-top",
                      {},
                      el("strong", {}, `${role.title} · ${role.company}`),
                      el(
                        "span.cb-pill." + (role.status === "Matched" ? "cb-pill-mutual" : "cb-pill-pay"),
                        {},
                        badgeText,
                      ),
                    ),
                    el("p.cb-card-sub", {}, `${role.area} · ${role.term} · ${role.workMode}`),
                    noteBox(`role:${role.id}`, role.company, `Draft a short intro to ${role.company}...`),
                  ),
                  el(
                    "div.cb-hub-actions",
                    {},
                    role.status !== "Matched" && role.companyInterested
                      ? el(
                          "button.cb-btn.cb-btn-primary",
                          {
                            type: "button",
                            onclick: () => {
                              update("role", role.id, { status: "Matched" });
                              toast(`Matched with ${role.company}!`);
                            },
                          },
                          "Match now",
                        )
                      : null,
                    el(
                      "button.cb-btn.cb-btn-ghost",
                      {
                        type: "button",
                        onclick: () => {
                          update("role", role.id, { status: "Open" });
                          toast(`Removed ${role.company} from ${role.status.toLowerCase()}.`);
                        },
                      },
                      "Remove",
                    ),
                  ),
                ),
              ),
            ),
      );
    }

    function renderStudentGroup(title, list, badgeText, emptyText) {
      return el(
        "div.cb-hub-section",
        {},
        el(
          "div.cb-hub-head",
          {},
          el("h3.cb-hub-title", {}, title),
          el("span.cb-pill", {}, `${list.length}`),
        ),
        list.length === 0
          ? empty(emptyText)
          : el(
              "div.cb-hub-list",
              {},
              ...list.map((student) =>
                el(
                  "div.cb-hub-item",
                  {},
                  el(
                    "div.cb-hub-main",
                    {},
                    el(
                      "div.cb-hub-top",
                      {},
                      el("strong", {}, `${student.name} · ${student.school}`),
                      el(
                        "span.cb-pill." + (student.status === "Matched" ? "cb-pill-mutual" : "cb-pill-pay"),
                        {},
                        badgeText,
                      ),
                    ),
                    el("p.cb-card-sub", {}, `${student.area} · ${student.term} · ${student.workMode}`),
                    noteBox(`student:${student.id}`, student.name, `Draft an interview note for ${student.name}...`),
                  ),
                  el(
                    "div.cb-hub-actions",
                    {},
                    el(
                      "button.cb-btn.cb-btn-ghost",
                      {
                        type: "button",
                        onclick: () => {
                          update("student", student.id, { status: "Available" });
                          toast(`Removed ${student.name} from ${student.status.toLowerCase()}.`);
                        },
                      },
                      "Remove",
                    ),
                  ),
                ),
              ),
            ),
      );
    }

    return el(
      "section.cb-wrap",
      {},
      el(
        "div.cb-panel",
        {},
        el("h2.cb-panel-title", {}, "Student ↔ Company Mutual Connections"),
        el(
          "p.cb-panel-sub",
          {},
          "Intro notes stay saved locally in this browser. Real-time messaging and email notifications can be connected later.",
        ),
      ),
      renderRoleGroup(
        "Matched Co-op Roles (Student side)",
        matchedRoles,
        "Mutual Match",
        "No mutual role matches yet. Connect with an interested company on the For Students tab.",
      ),
      renderRoleGroup(
        "Shortlisted Roles (Waiting on company)",
        shortlistedRoles,
        "Shortlisted",
        "Nothing shortlisted yet.",
      ),
      renderStudentGroup(
        "Matched Students (Company side)",
        matchedStudents,
        "Mutual Match",
        "No mutual student matches yet. Match with an interested student on the For Companies tab.",
      ),
      renderStudentGroup(
        "Invited Students (Waiting on student)",
        invitedStudents,
        "Invited",
        "No pending student invites yet.",
      ),
    );
  },
};

export const css = `
  .cb-wrap {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .cb-panel {
    background: var(--card);
    border: var(--edge);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 1.15rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }

  .cb-panel-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .cb-panel-title {
    margin: 0;
    font-family: var(--display);
    font-size: 1.15rem;
    font-weight: 700;
    color: var(--ink);
  }

  .cb-panel-sub {
    margin: 0.2rem 0 0;
    color: var(--muted);
    font-size: 0.9rem;
  }

  .cb-controls {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 0.75rem;
  }

  .cb-field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .cb-field-wide {
    grid-column: span 2;
  }

  @media (max-width: 720px) {
    .cb-field-wide {
      grid-column: span 1;
    }
  }

  .cb-label {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .cb-input, .cb-textarea {
    width: 100%;
    box-sizing: border-box;
    font: 0.92rem var(--font);
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: calc(var(--radius) * 0.75);
    padding: 0.52rem 0.7rem;
  }

  .cb-input:focus, .cb-textarea:focus {
    outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
    border-color: var(--accent);
  }

  .cb-sim-note {
    margin: 0;
    font-size: 0.8rem;
    color: var(--muted);
  }

  .cb-toolbar {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    flex-wrap: wrap;
  }

  .cb-search {
    flex: 1 1 240px;
    background: var(--card);
  }

  .cb-filter-select {
    flex: 0 1 200px;
    background: var(--card);
  }

  .cb-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.88rem;
    color: var(--ink);
    cursor: pointer;
    user-select: none;
    padding: 0.45rem 0.7rem;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: calc(var(--radius) * 0.75);
  }

  .cb-count {
    font-size: 0.84rem;
    color: var(--muted);
    margin-left: auto;
  }

  .cb-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
    gap: 0.9rem;
  }

  .cb-card {
    background: var(--card);
    border: var(--edge);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 1.05rem 1.15rem;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    transition: border-color 0.15s ease, transform 0.15s ease;
  }

  .cb-card:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
    transform: translateY(-1px);
  }

  .cb-card.is-matched {
    border-color: light-dark(#15803d, #4ade80);
    box-shadow: 0 0 0 1px color-mix(in srgb, light-dark(#15803d, #4ade80) 25%, transparent);
  }

  .cb-card-top {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 0.75rem;
  }

  .cb-card-title {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 700;
    color: var(--ink);
    line-height: 1.25;
  }

  .cb-card-sub {
    margin: 0.2rem 0 0;
    font-size: 0.86rem;
    color: var(--muted);
  }

  .cb-card-sub strong {
    color: var(--ink);
    font-weight: 600;
  }

  .cb-score {
    flex: 0 0 auto;
    min-width: 56px;
    text-align: center;
    padding: 0.35rem 0.5rem;
    border-radius: calc(var(--radius) * 0.8);
    display: flex;
    flex-direction: column;
    line-height: 1.1;
  }

  .cb-score strong {
    font-size: 1rem;
    font-weight: 800;
  }

  .cb-score span {
    font-size: 0.68rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.85;
  }

  .cb-score-high {
    background: color-mix(in srgb, light-dark(#15803d, #4ade80) 14%, transparent);
    color: light-dark(#166534, #86efac);
  }

  .cb-score-mid {
    background: color-mix(in srgb, var(--accent) 13%, transparent);
    color: var(--accent);
  }

  .cb-score-low {
    background: color-mix(in srgb, var(--ink) 8%, transparent);
    color: var(--muted);
  }

  .cb-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .cb-pill {
    display: inline-flex;
    align-items: center;
    font-size: 0.76rem;
    font-weight: 600;
    padding: 0.18rem 0.55rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ink) 7%, transparent);
    color: var(--ink);
  }

  .cb-pill-pay {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }

  .cb-pill-mutual {
    background: color-mix(in srgb, light-dark(#15803d, #4ade80) 16%, transparent);
    color: light-dark(#166534, #86efac);
  }

  .cb-desc {
    margin: 0;
    font-size: 0.88rem;
    color: var(--muted);
    line-height: 1.45;
  }

  .cb-skills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.32rem;
  }

  .cb-skill {
    font-size: 0.74rem;
    padding: 0.14rem 0.48rem;
    border-radius: 6px;
    border: 1px solid var(--line);
    color: var(--muted);
    background: transparent;
  }

  .cb-skill.is-hit {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    color: var(--accent);
    font-weight: 600;
  }

  .cb-card-actions {
    margin-top: auto;
    padding-top: 0.2rem;
    display: flex;
    gap: 0.5rem;
    align-items: center;
    flex-wrap: wrap;
  }

  .cb-btn {
    appearance: none;
    border: 1px solid transparent;
    border-radius: calc(var(--radius) * 0.75);
    padding: 0.46rem 0.85rem;
    font: 600 0.85rem var(--font);
    cursor: pointer;
    transition: opacity 0.15s ease, background 0.15s ease;
  }

  .cb-btn:hover {
    opacity: 0.9;
  }

  .cb-btn-primary {
    background: var(--accent);
    color: var(--on-accent);
  }

  .cb-btn-soft {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }

  .cb-btn-matched {
    background: light-dark(#15803d, #22c55e);
    color: #ffffff;
  }

  .cb-btn-ghost {
    background: transparent;
    border-color: var(--line);
    color: var(--ink);
  }

  .cb-empty {
    grid-column: 1 / -1;
  }

  .cb-hub-section {
    background: var(--card);
    border: var(--edge);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 1.05rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .cb-hub-head {
    display: flex;
    align-items: center;
    gap: 0.55rem;
  }

  .cb-hub-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    color: var(--ink);
  }

  .cb-hub-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .cb-hub-item {
    border: 1px solid var(--line);
    border-radius: calc(var(--radius) * 0.8);
    padding: 0.85rem;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .cb-hub-main {
    flex: 1 1 300px;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .cb-hub-top {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .cb-note-row {
    display: flex;
    gap: 0.5rem;
    align-items: flex-end;
    flex-wrap: wrap;
  }

  .cb-note-row .cb-textarea {
    flex: 1 1 240px;
    resize: vertical;
  }

  .cb-hub-actions {
    display: flex;
    gap: 0.45rem;
    align-items: center;
  }
`;
