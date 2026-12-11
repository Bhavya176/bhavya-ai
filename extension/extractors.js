// Pure extraction & formatting helpers for Bhavya AI Side Panel Copilot.

(function (root) {
  function sanitizeCell(val) {
    return String(val ?? "")
      .replace(/\s+/g, " ")
      .replace(/\|/g, "\\|")
      .trim();
  }

  function tableRowsToMarkdown(rows, maxRows) {
    if (!Array.isArray(rows) || rows.length === 0) return "";
    const cap = typeof maxRows === "number" && maxRows > 0 ? maxRows : 50;
    const sliced = rows.slice(0, cap);
    const colCount = Math.max.apply(
      null,
      sliced.map((r) => (Array.isArray(r) ? r.length : 0)),
    );
    if (colCount <= 0) return "";

    const norm = (row) => {
      const cells = [];
      for (let i = 0; i < colCount; i++) {
        cells.push(sanitizeCell(row[i]));
      }
      return "| " + cells.join(" | ") + " |";
    };

    const header = norm(sliced[0]);
    const sep = "| " + new Array(colCount).fill("---").join(" | ") + " |";
    const body = sliced.slice(1).map(norm);
    const out = [header, sep].concat(body);
    if (rows.length > cap) {
      out.push("\n... (" + (rows.length - cap) + " additional rows omitted)");
    }
    return out.join("\n");
  }

  function escapeCsvCell(val) {
    let str = String(val ?? "").replace(/\r\n|\r|\n/g, " ");
    // CSV/formula injection: a cell starting with = + - @ (or tab/CR) is
    // evaluated as a formula by Excel/Sheets. Prefix with a single quote.
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    if (str.includes(",") || str.includes('"')) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function tableRowsToCsv(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return "";
    return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
  }

  function formatPageSummaryPrompt(data) {
    const title = String(data?.title || "Current Page").trim();
    const url = String(data?.url || "").trim();
    const selection = String(data?.selection || "").trim();
    const text = String(data?.text || "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 12000);

    const parts = [
      "Summarize the active web page clearly with key takeaways and action items.",
      "Title: " + title,
    ];
    if (url) parts.push("URL: " + url);
    if (selection) parts.push("Selected highlight:\n" + selection.slice(0, 2000));
    if (text) parts.push("Extracted page text:\n" + text);
    return parts.join("\n\n");
  }

  function formatYouTubePrompt(data) {
    const title = String(data?.title || "YouTube Video").trim();
    const channel = String(data?.channel || "").trim();
    const url = String(data?.url || "").trim();
    const chapters = Array.isArray(data?.chapters) ? data.chapters.slice(0, 40) : [];
    const transcript = String(data?.transcript || "")
      .trim()
      .slice(0, 14000);

    const parts = ["Summarize this YouTube video with timestamped highlights and key insights:"];
    parts.push("Video: " + title + (channel ? " — " + channel : ""));
    if (url) parts.push("URL: " + url);
    if (chapters.length > 0) parts.push("Chapters:\n" + chapters.join("\n"));
    if (transcript) {
      parts.push("Transcript / Captions:\n" + transcript);
    } else if (data?.description) {
      parts.push("Description:\n" + String(data.description).slice(0, 4000));
    }
    return parts.join("\n\n");
  }

  root.BhavyaExtractors = {
    tableRowsToMarkdown,
    tableRowsToCsv,
    formatPageSummaryPrompt,
    formatYouTubePrompt,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
