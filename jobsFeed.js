// Zero-dependency Live External Job Aggregator for Co-opBridge (Canada-focused)
// Fetches real public job listings from free, no-key-required APIs:
//   - Jobicy Canada feed (https://jobicy.com/api/v2/remote-jobs?count=50&geo=canada)
//   - Remotive (https://remotive.com/api/remote-jobs?limit=60) filtered for Canada / North America / Worldwide
// Results are normalized and cached in memory for 15 minutes.

const CACHE_TTL_MS = 15 * 60 * 1000;
let cache = {
  fetchedAt: 0,
  jobs: [],
  sources: [],
};

function stripHtml(html) {
  return String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyArea(title, category, tags) {
  const hay = `${title} ${category} ${(tags || []).join(" ")}`.toLowerCase();
  if (/cyber|security|soc|infosec|pentest/.test(hay)) return "Cybersecurity & IT";
  if (/devops|sre|cloud|kubernetes|aws|infrastructure|platform/.test(hay)) return "Cloud & DevOps";
  if (/data|machine learning|ml\b|ai\b|analytics|scientist|nlp|python/.test(hay)) return "Data Science & AI";
  if (/game|unity|unreal|ar\/vr|3d /.test(hay)) return "Game Development & AR/VR";
  if (/ux|ui|product design|figma|designer/.test(hay)) return "Product & UX Design";
  if (/graphic|video|media|content|creative|brand/.test(hay)) return "Graphic Design & Media";
  if (/architect|interior/.test(hay)) return "Architecture & Interior Design";
  if (/mobile|ios|android|flutter|react native|frontend|web/.test(hay)) return "Web & Mobile Development";
  if (/robot|mechanical|cad|solidworks|mechatron/.test(hay)) return "Mechanical & Robotics";
  if (/electrical|firmware|embedded|hardware|pcb|fpga/.test(hay)) return "Electrical & Hardware";
  if (/civil|structural/.test(hay)) return "Civil & Structural Engineering";
  if (/chemical|process/.test(hay)) return "Chemical & Process Engineering";
  if (/aerospace|aviation/.test(hay)) return "Aerospace Engineering";
  if (/sustainab|environment|climate/.test(hay)) return "Environmental & Sustainability";
  if (/supply chain|logistics|procurement/.test(hay)) return "Supply Chain & Logistics";
  if (/account|audit|tax|bookkeep/.test(hay)) return "Accounting & Audit";
  if (/finance|bank|invest|quant|fintech/.test(hay)) return "Finance & Banking";
  if (/market|seo|growth|social media|sales/.test(hay)) return "Marketing & Growth";
  if (/hr\b|human resource|recruit|talent|people ops/.test(hay)) return "Human Resources & Talent";
  if (/legal|law|compliance|policy|counsel/.test(hay)) return "Law, Policy & Compliance";
  if (/biotech|biology|pharma|lab|clinical/.test(hay)) return "Biotech & Life Sciences";
  if (/nurs|health|medical|clinic/.test(hay)) return "Healthcare & Nursing";
  if (/business|operations|project manager|product manager|analyst/.test(hay)) return "Business & Operations";
  if (/software|developer|engineer|backend|full.?stack|java|node|react|typescript/.test(hay)) {
    return "Software Engineering";
  }
  return "Software Engineering";
}

function isCoopOrEarlyCareer(title, description) {
  const hay = `${title} ${description.slice(0, 400)}`.toLowerCase();
  return /\b(co-?op|intern|internship|student|graduate|new grad|junior|entry[- ]level|trainee|apprentice|fellowship|associate)\b/.test(
    hay,
  );
}

function isCanadaEligible(location) {
  const loc = String(location || "").toLowerCase();
  if (!loc) return false;
  return /\b(canada|toronto|vancouver|montreal|waterloo|ottawa|calgary|edmonton|winnipeg|quebec|ontario|british columbia|alberta|mississauga|kitchener|halifax|victoria|hamilton|london, on|north america|americas|worldwide|anywhere)\b/.test(
    loc,
  );
}

function safeExternalUrl(url) {
  try {
    const parsed = new URL(String(url || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

async function fetchJobicyCanada() {
  try {
    const res = await fetch("https://jobicy.com/api/v2/remote-jobs?count=50&geo=canada", {
      headers: { "User-Agent": "Co-opBridge/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.jobs) ? data.jobs : [];
    return list.map((j) => {
      const desc = stripHtml(j.jobExcerpt || j.jobDescription);
      const industry = Array.isArray(j.jobIndustry) ? j.jobIndustry.join(" ") : String(j.jobIndustry || "");
      const tags = [j.jobLevel, ...(Array.isArray(j.jobIndustry) ? j.jobIndustry : [])]
        .filter(Boolean)
        .slice(0, 5);
      return {
        id: `jobicy-${j.id}`,
        source: "Jobicy Canada",
        title: String(j.jobTitle || "").trim(),
        company_name: String(j.companyName || "Company").trim(),
        area: classifyArea(j.jobTitle, industry, tags),
        work_mode: "Remote",
        location: String(j.jobGeo || "Canada (Remote)").trim(),
        term: isCoopOrEarlyCareer(j.jobTitle, desc) ? "Student / Entry-level" : "All terms",
        is_early_career: isCoopOrEarlyCareer(j.jobTitle, desc),
        is_canada: true,
        skills: tags.join(", "),
        summary: desc.slice(0, 220) + (desc.length > 220 ? "…" : ""),
        apply_url: safeExternalUrl(j.url),
        published_at: j.pubDate || "",
      };
    });
  } catch (err) {
    console.error("[jobsFeed:jobicy]", err.message);
    return [];
  }
}

async function fetchRemotive() {
  try {
    const res = await fetch("https://remotive.com/api/remote-jobs?limit=60", {
      headers: { "User-Agent": "Co-opBridge/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.jobs) ? data.jobs : [];
    return list.slice(0, 60).map((j) => {
      const desc = stripHtml(j.description);
      const tags = Array.isArray(j.tags) ? j.tags.slice(0, 6) : [];
      const loc = String(j.candidate_required_location || "Remote").trim();
      return {
        id: `remotive-${j.id}`,
        source: "Remotive",
        title: String(j.title || "").trim(),
        company_name: String(j.company_name || "Company").trim(),
        area: classifyArea(j.title, j.category, tags),
        work_mode: "Remote",
        location: loc,
        term: isCoopOrEarlyCareer(j.title, desc) ? "Student / Entry-level" : "All terms",
        is_early_career: isCoopOrEarlyCareer(j.title, desc),
        is_canada: isCanadaEligible(loc),
        skills: tags.join(", "),
        summary: desc.slice(0, 220) + (desc.length > 220 ? "…" : ""),
        apply_url: safeExternalUrl(j.url),
        published_at: j.publication_date || "",
      };
    });
  } catch (err) {
    console.error("[jobsFeed:remotive]", err.message);
    return [];
  }
}

export async function getExternalJobs({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.jobs.length > 0 && now - cache.fetchedAt < CACHE_TTL_MS) {
    return {
      jobs: cache.jobs,
      sources: cache.sources,
      cached: true,
      fetchedAt: new Date(cache.fetchedAt).toISOString(),
    };
  }

  const [jobicy, remotive] = await Promise.all([fetchJobicyCanada(), fetchRemotive()]);
  const combined = [...jobicy, ...remotive].filter((j) => j.title && j.apply_url);

  // Deduplicate by title + company
  const seen = new Set();
  const deduped = [];
  for (const job of combined) {
    const key = `${job.title.toLowerCase()}|${job.company_name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(job);
  }

  // Sort Canada-eligible first, then early-career/intern/co-op first
  deduped.sort(
    (a, b) =>
      Number(b.is_canada) - Number(a.is_canada) ||
      Number(b.is_early_career) - Number(a.is_early_career),
  );

  const sources = [];
  if (jobicy.length > 0) sources.push({ name: "Jobicy Canada", count: jobicy.length });
  if (remotive.length > 0) sources.push({ name: "Remotive", count: remotive.length });

  cache = { fetchedAt: now, jobs: deduped, sources };
  return {
    jobs: deduped,
    sources,
    cached: false,
    fetchedAt: new Date(now).toISOString(),
  };
}
