// Fills a running backend with demo voters and campaigns: npm run seed
const API = (process.env.API_URL || "http://localhost:3000") + "/api";
const PASSWORD = "voter123";

async function call(path, body, token) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
  return data;
}

const VOTERS = [
  ["Aarav Sharma", "aarav", "VTR-101"],
  ["Diya Patel", "diya", "VTR-102"],
  ["Kabir Singh", "kabir", "VTR-103"],
  ["Ananya Rao", "ananya", "VTR-104"],
  ["Vihaan Gupta", "vihaan", "VTR-105"],
  ["Isha Nair", "isha", "VTR-106"],
];

(async () => {
  const { token } = await call("/auth/login", { username: "admin", password: process.env.ADMIN_PASSWORD || "admin123" });

  for (const [name, username, voterId] of VOTERS) {
    try {
      await call("/auth/register", { name, username, voterId, password: PASSWORD });
      console.log(`+ voter ${username}`);
    } catch (e) {
      if (e.status !== 409) throw e;
    }
  }
  const { approved } = await call("/admin/voters/approve-all", {}, token);
  console.log(`Approved ${approved} voter(s)`);

  const t = Math.floor(Date.now() / 1000);
  const campaigns = [
    {
      title: "Student Council President 2026",
      description: "Elect the student council president for the 2026–27 academic year.",
      startTime: t, endTime: t + 24 * 3600,
      candidates: [{ name: "Asha Patil", party: "Progressive Front" }, { name: "Ravi Kumar", party: "Students United" }, { name: "Meera Iyer", party: "Independent" }],
    },
    {
      title: "Tech Fest Theme",
      description: "Vote for this year's tech fest theme.",
      startTime: t, endTime: t + 2 * 3600,
      candidates: [{ name: "AI & Society", party: "" }, { name: "Green Tech", party: "" }, { name: "Space Frontier", party: "" }],
    },
    {
      title: "Sports Captain",
      description: "Choose the college sports captain.",
      startTime: t + 3600, endTime: t + 3 * 24 * 3600,
      candidates: [{ name: "Rohan Desai", party: "Cricket" }, { name: "Sneha Kulkarni", party: "Athletics" }],
    },
  ];
  for (const c of campaigns) {
    await call("/campaigns", c, token);
    console.log(`+ campaign "${c.title}"`);
  }
  console.log(`\nDone. Voter logins: ${VOTERS.map((v) => v[1]).join(", ")} (password: ${PASSWORD})`);
})().catch((e) => {
  console.error(`Seed failed: ${e.message}. Is the backend running (npm run dev)?`);
  process.exit(1);
});
