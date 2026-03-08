require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const jwt = require("jsonwebtoken");

const pdfMake = require("pdfmake/build/pdfmake");
const pdfFonts = require("pdfmake/build/vfs_fonts");
pdfMake.vfs = pdfFonts;

const app = express();
const PORT = 5000;

app.use(cors());
app.use(express.json());

/* ---------------- MONGO ---------------- */

mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => console.log("✅ Mongo connected"))
  .catch((err) => console.error("Mongo error:", err));

const ReportSchema = new mongoose.Schema({
  userId: String,
  runId: String,
  vendor: String,
  score: Number,
  risks: [String],
  fixes: [String],
  steps: Array,
  summary: String,
  details: Object,
  createdAt: { type: Date, default: Date.now },
});

const Report = mongoose.model("Report", ReportSchema);

/* ---------------- AUTH ---------------- */

const auth = (req, res, next) => {
  const token = req.header("Authorization")?.replace("Bearer ", "");

  if (!token) return res.status(401).json({ msg: "No token" });

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ msg: "Invalid token" });
  }
};

/* ---------------- TINYFISH ---------------- */

const ENDPOINT = "https://agent.tinyfish.ai/v1/automation/run-sse";

/* ---------------- AUDIT ---------------- */

app.post("/audit", auth, async (req, res) => {
  let { vendor } = req.body;

  if (!vendor) return res.status(400).json({ msg: "Vendor required" });

  if (!vendor.startsWith("http")) vendor = "https://" + vendor;

  console.log("\n🔍 Auditing:", vendor);

  const goal = `
Perform a vendor security audit for ${vendor}

Tasks:
1. Visit the website
2. Find Privacy Policy, Terms and Security pages
3. Extract:
   - data retention
   - data sharing
4. Check:
   - HTTPS
   - compliance claims
   - security practices

Return JSON:
{
steps:[],
result:{
score:1-10,
risks:[],
fixes:[]
},
audit_summary:""
}
`;

  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "X-API-Key": process.env.TINYFISH_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url: vendor,
        goal,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(text);
    }

    console.log("🚀 TinyFish stream started\n");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    let finalOutput = null;
    let livePrinted = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value);
      const lines = chunk.split("\n");

      for (const line of lines) {
        if (!line.startsWith("data:")) continue;

        const data = line.replace("data:", "").trim();

        try {
          const event = JSON.parse(data);

          /* ---- LIVE VIEW ---- */

          if (
            event.type === "STREAMING_URL" ||
            event.streamingUrl ||
            event.liveViewUrl
          ) {
            const live = event.streamingUrl || event.liveViewUrl || event.url;

            if (!livePrinted) {
              console.log("\n🔴 LIVE BROWSER SESSION");
              console.log(live);
              console.log("");
              livePrinted = true;
            }
          }

          /* ---- LOGS ---- */

          if (event.type === "log" || event.type === "PROGRESS") {
            const msg = event.message || event.purpose || event.content || "";

            console.log("🟢", msg);
          }

          /* ---- FINAL RESULT ---- */

          if (
            event.type === "result" ||
            event.type === "final" ||
            event.status === "COMPLETED"
          ) {
            finalOutput = event.data || event.output || event.result || event;
          }

          /* ---- DIRECT RESULT CASE ---- */

          if (event.steps && event.result) {
            finalOutput = event;
          }
        } catch {}
      }
    }

    if (!finalOutput) {
      throw new Error("No final result received");
    }

    /* -------- PARSE FINAL JSON -------- */

    const steps = finalOutput.steps || [];
    const result = finalOutput.result || {};

    const score = result.score || 5;
    const risks = result.risks || [];
    const fixes = result.fixes || [];
    const summary = finalOutput.audit_summary || "";

    const report = new Report({
      userId: req.user.id,
      runId: Date.now().toString(),
      vendor,
      score,
      risks,
      fixes,
      steps,
      summary,
      details: finalOutput,
    });

    await report.save();

    res.json({
      reportId: report._id,
      score,
      risks,
    });
  } catch (err) {
    console.error("❌ Audit error:", err.message);

    res.status(500).json({
      msg: "Audit failed",
      error: err.message,
    });
  }
});

/* ---------------- REPORT LIST ---------------- */

app.get("/reports", auth, async (req, res) => {
  const reports = await Report.find({
    userId: req.user.id,
  }).sort({ createdAt: -1 });

  res.json(
    reports.map((r) => ({
      id: r._id,
      vendor: r.vendor,
      score: r.score,
      risks: r.risks,
      date: r.createdAt,
    })),
  );
});

/* ---------------- PDF REPORT ---------------- */

app.get("/report/:id/download", auth, async (req, res) => {
  const report = await Report.findOne({
    _id: req.params.id,
    userId: req.user.id,
  });

  if (!report) return res.status(404).json({ msg: "Not found" });

  const docDefinition = {
    content: [
      { text: "VendorShield Security Report", style: "header" },

      { text: `Vendor: ${report.vendor}` },
      { text: `Score: ${report.score}/10` },
      { text: `Date: ${report.createdAt.toLocaleDateString()}` },

      { text: "\nSummary", style: "sub" },
      { text: report.summary || "No summary available" },

      { text: "\nRisks", style: "sub" },
      ...report.risks.map((r) => ({ text: "• " + r })),

      { text: "\nRecommended Fixes", style: "sub" },
      ...report.fixes.map((f) => ({ text: "• " + f })),

      { text: "\nAudit Steps", style: "sub" },
      ...report.steps.map((s) => ({
        text: `${s.step}. ${s.description}`,
      })),
    ],

    styles: {
      header: { fontSize: 20, bold: true },
      sub: { fontSize: 14, bold: true, margin: [0, 10] },
    },
  };

  const pdf = pdfMake.createPdf(docDefinition);

  pdf.getBuffer((buffer) => {
    res.set("Content-Type", "application/pdf");

    res.set(
      "Content-Disposition",
      `attachment; filename=${report.vendor}-audit.pdf`,
    );

    res.send(buffer);
  });
});

/* ---------------- LOGIN ---------------- */

app.post("/login", (req, res) => {
  const { email, password } = req.body;

  if (email === "test@vendorshield.com" && password === "pass") {
    const token = jwt.sign({ id: "user123" }, process.env.JWT_SECRET, {
      expiresIn: "1h",
    });

    return res.json({ token });
  }

  res.status(401).json({ msg: "Invalid creds" });
});

/* ---------------- START SERVER ---------------- */

app.listen(PORT, () =>
  console.log(`🚀 Server running on http://localhost:${PORT}`),
);
